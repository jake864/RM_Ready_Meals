import Link from "next/link";
import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Order RM Ready Meals",
  description:
    "Choose your weekly meal pack and collect at CrossFit Ocean Grove.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <header>
          <Link className="brand" href="/">
            RM
            <span>
              READY
              <br />
              MEALS
            </span>
          </Link>
        </header>
        {children}
      </body>
    </html>
  );
}
