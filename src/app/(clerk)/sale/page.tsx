import { cols } from "@/domain/collections";
import { requireClerkPage } from "@/lib/clerkPage";
import { getDb } from "@/lib/db";
import { SaleScreen } from "@/components/count/SaleScreen";

export const metadata = { title: "Record sale · BabyBargains Stock" };

export default async function SalePage() {
  const session = await requireClerkPage();
  const products = await cols(await getDb()).products.find({}, { projection: { name: 1, price: 1 } }).sort({ name: 1 }).toArray();
  return <SaleScreen products={products.map((p) => ({ sku: p._id, name: p.name, price: p.price }))} owner={`${session.branchId}:${session.exp}`} />; // a new sign-in drops the basket
}
