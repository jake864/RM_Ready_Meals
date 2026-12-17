import { createHash } from "node:crypto";
import { z } from "zod";
import { admin, db, failure } from "@/lib/server";
import { summarize } from "@/lib/domain";

export const maxDuration = 60;

const printableStatuses = ["confirmed", "preparing", "packed", "dispatched", "collected"];
const bridgeResult = z.object({
  status: z.enum(["submitted", "failed", "unknown"]),
  message: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    await admin(request);
    const { batch_id, test, reprint, test_note, swap_test_quantities } = z.object({
      batch_id: z.uuid(), test: z.boolean().default(false), reprint: z.boolean().default(false),
      test_note: z.string().trim().max(100).default(""), swap_test_quantities: z.boolean().default(false),
    }).parse(await request.json());
    if ((reprint || test_note || swap_test_quantities) && !test) throw new Error("Explicit Rune reprints are available for test slips only.");
    const secret = process.env.RM_PRINT_BRIDGE_SECRET;
    const origin = process.env.FARMDOG_OPS_URL;
    if (!secret || !origin || process.env.LIGHTSPEED_PRINTING_ENABLED !== "true") {
      return Response.json({ error: "Rune printer dispatch is not configured." }, { status: 503 });
    }
    const endpoint = new URL("/api/integrations/rm/print", origin);
    if (endpoint.protocol !== "https:") throw new Error("FarmDog Ops requires HTTPS.");

    if (test && !process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
      throw new Error("Test printing requires Stripe test mode.");
    }
    const database = db();
    const [batch, orders, meals] = await Promise.all([
      database.from("production_batches").select("production_date,cutoff_at").eq("id", batch_id).single(),
      database.from("orders").select("id,customer_name,status,total_cents,stripe_session_id,order_items(meal_id,quantity)")
        .eq("batch_id", batch_id).in("status", [...printableStatuses, "pending"]).order("created_at"),
      database.from("meals").select("id,name"),
    ]);
    if (batch.error || orders.error || meals.error) {
      throw new Error("Could not load the RM cooking batch.");
    }
    if (!test && Date.now() < Date.parse(batch.data.cutoff_at)) throw new Error("Print after the order cutoff.");
    if (!test && orders.data.some((order) => order.status === "pending")) throw new Error("A checkout is still pending. Wait for Stripe to settle or expire it before printing.");
    const paidOrders = orders.data.filter((order) =>
      printableStatuses.includes(order.status) && (!test || order.stripe_session_id?.startsWith("cs_test_")),
    );
    if (!paidOrders.length) throw new Error(test ? "There are no Stripe test orders in this batch." : "There are no paid orders in this batch.");
    const headingPrefix = test ? "TEST - DO NOT PREPARE\n" : "";

    const names = new Map(meals.data.map((meal) => [meal.id, meal.name]));
    function mealLine(id: string, quantity: number) {
      const name = names.get(id);
      if (!name) throw new Error("A paid order has an unknown meal.");
      return `${quantity} x ${name}`;
    }

    const date = batch.data.production_date;
    const totals = summarize(paidOrders);
    const productIds = new Map([
      ["nasi", 23936945],
      ["ragu", 23936975],
      ["butter chicken", 23937009],
      ["beef massaman", 23937006],
    ]);
    if (swap_test_quantities && paidOrders[0].order_items.length !== 2) {
      throw new Error("Swapping test quantities requires exactly two meal types.");
    }
    const packing = (test ? paidOrders.slice(0, 1) : paidOrders).map((order) => ({
      orderId: order.id,
      note: [
        `${headingPrefix}RM PACKING • ${date}`,
        `${order.customer_name.replace(/\s+/g, " ").trim()} • ${order.id.slice(0, 8)}`,
        ...(test_note ? [test_note.replace(/\s+/g, " ")] : []),
      ].join("\n"),
      items: order.order_items.map(({ meal_id, quantity }, index) => {
        const name = names.get(meal_id);
        const product_id = productIds.get(meal_id) ?? productIds.get(name?.trim().toLowerCase() ?? "");
        if (!product_id) throw new Error(`No Rune Lightspeed product is mapped for ${name ?? meal_id}.`);
        return { product_id, quantity: swap_test_quantities ? order.order_items[1 - index].quantity : quantity };
      }),
    }));
    const documents: { orderId: string | null; note: string; items?: { product_id: number; quantity: number }[] }[] = test
      ? packing
      : [
          {
            orderId: null,
            note: [
              `RM COOKING • ${date}`,
              ...Object.entries(totals.quantities).map(([id, quantity]) => mealLine(id, quantity)),
              `Total: ${totals.meals} meals`,
            ].join("\n"),
          },
          ...packing,
        ];
    if (documents.some(({ note }) => note.length > 255)) {
      throw new Error("A docket exceeds 255 characters. Shorten the meal or customer names before dispatching.");
    }

    let submitted = 0;
    let alreadySubmitted = 0;
    const deadline = Date.now() + 18_000;
    for (const [index, document] of documents.entries()) {
      if (Date.now() >= deadline) {
        return Response.json({ submitted, alreadySubmitted, remaining: documents.length - index });
      }
      const key = `rm-${test ? "test-" : ""}${batch_id}-${document.orderId ?? "batch"}`;
      const testHash = test ? createHash("sha256").update(key).digest("hex") : "";
      const dispatchKey = test
        ? `rm-${testHash.slice(0, 8)}-${testHash.slice(8, 12)}-${testHash.slice(12, 16)}-${testHash.slice(16, 20)}-${testHash.slice(20, 32)}-batch`
        : key;
      let attempt = 1;
      const claim = await database.from("print_jobs").insert({
        batch_id,
        order_id: document.orderId,
        document_key: key,
        provider: "farmdog_ops",
        status: "queued",
        attempts: 1,
      });
      if (claim.error) {
        if (claim.error.code !== "23505") throw new Error("Could not reserve the print job.");
        const existing = await database.from("print_jobs").select("status,last_error,attempts").eq("document_key", key).single();
        if (!existing.error && existing.data.status === "submitted" && !reprint) {
          alreadySubmitted++;
          continue;
        }
        if (existing.error || (existing.data.status !== "failed" && !(reprint && existing.data.status === "submitted"))) {
          throw new Error(existing.data?.last_error || "A docket is already queued or needs checking. Check Print jobs before retrying.");
        }
        attempt = existing.data.attempts + 1;
        const retry = await database.from("print_jobs")
          .update({ status: "queued", attempts: attempt, last_error: null })
          .eq("document_key", key)
          .eq("status", existing.data.status)
          .eq("attempts", existing.data.attempts)
          .select("id").maybeSingle();
        if (retry.error || !retry.data) throw new Error("Another request is handling this docket.");
      }

      let result: z.infer<typeof bridgeResult> = {
        status: "unknown",
        message: "FarmDog Ops did not confirm dispatch. Check Lightspeed and the printer.",
      };
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
          body: JSON.stringify({ key: `${dispatchKey}-${attempt}`, note: document.note, items: document.items }),
          redirect: "error",
          signal: AbortSignal.timeout(35_000),
        });
        if (response.ok) result = bridgeResult.parse(await response.json());
        else if ([400, 401, 413, 503].includes(response.status)) {
          result = { status: "failed", message: `FarmDog Ops rejected dispatch (HTTP ${response.status}).` };
        }
      } catch {
        // Do not automatically retry a request that might have reached the printer.
      }

      const saved = await database.from("print_jobs")
        .update({ status: result.status, last_error: result.message ?? null })
        .eq("document_key", key);
      if (saved.error) throw new Error("Could not record dispatch. Check Lightspeed before resending.");
      if (result.status !== "submitted") throw new Error(result.message || "Docket dispatch needs checking.");
      submitted++;
    }
    return Response.json({ submitted, alreadySubmitted, remaining: 0 });
  } catch (error) {
    return failure(error);
  }
}
