import { PaymentPage } from "@/components/app/payment/payment-page"

export default async function Payment({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <PaymentPage id={id} />
}
