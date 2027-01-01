// Postgres running inside the browser; data persists in IndexedDB.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
export const client = new PGlite("idb://ira");
export const db = drizzle(client);
