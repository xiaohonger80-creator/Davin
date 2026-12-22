import "server-only";
import "./paths"; // sets KVAOS_STORAGE_DIR before the database opens
import { getDb } from "@kvaos/db";

export const db = () => getDb();
export { tables, eq, and, desc, asc, newId, inArray, ledger } from "@kvaos/db";
