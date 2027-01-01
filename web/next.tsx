// Minimal browser stand-ins for the Next.js imports used by the app.
import React, { Suspense, useEffect, useMemo, useState } from "react";
export const route = () => location.hash.slice(1) || "/";
export function useRoute() {
  const [r, set] = useState(route());
  useEffect(() => { const f = () => set(route()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return r;
}
export default function Link({ href, ...p }: any) { return <a {...p} href={"#" + href} />; }
const go = (u: string) => { location.hash = u; };
export const useRouter = () => ({ push: go, replace: go });
export function useSearchParams() { const q = useRoute().split("?")[1] || ""; return useMemo(() => new URLSearchParams(q), [q]); }
export function dynamic(load: () => Promise<any>) {
  const L = React.lazy(async () => { const m = await load(); return { default: m.default ?? m }; });
  return (p: any) => <Suspense fallback={null}><L {...p} /></Suspense>;
}
export const NextResponse = { json: (d: unknown, i?: ResponseInit) => Response.json(d, i) };
