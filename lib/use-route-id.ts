"use client";

import { useParams, useSearchParams } from "next/navigation";
import { getNativeRouteId } from "./app-url";

export function useRouteId(): string {
  const params = useParams();
  const searchParams = useSearchParams();
  return getNativeRouteId(params?.id, searchParams.get("id"));
}
