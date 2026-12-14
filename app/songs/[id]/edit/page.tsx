import { Suspense } from "react";
import SongEditPage from "./page-client";

export function generateStaticParams() {
  return process.env.CAPACITOR_BUILD === "1" ? [{ id: "__native__" }] : [];
}

export default function Page() {
  return <Suspense fallback={null}><SongEditPage /></Suspense>;
}
