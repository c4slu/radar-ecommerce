import { redirect } from "next/navigation";

/** O app é só o radar de oportunidades: a home leva direto para ele. */
export default function Home() {
  redirect("/oportunidades");
}
