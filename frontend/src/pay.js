// Razorpay's checkout for an accepted guest. The server makes the order (and decides the amount); their script is only
// fetched when someone actually pays. A spot is confirmed by Razorpay telling our server, never by this page.
import { apiCall } from "./auth.js";

const loadCheckout = () => window.Razorpay ? Promise.resolve() : new Promise((resolve, reject) => {
  const s = document.createElement("script");
  s.src = "https://checkout.razorpay.com/v1/checkout.js";
  s.onload = resolve;
  s.onerror = () => { s.remove(); reject(new Error("checkout didn't load")); };
  document.head.append(s);
});

export async function payForSpot(session, eventId, paid) {
  const o = await apiCall(session, `/api/events/${encodeURIComponent(eventId)}/pay`, { method: "POST" });
  await loadCheckout();
  new window.Razorpay({ key: o.key_id, order_id: o.order_id, amount: o.amount, currency: o.currency, name: "PeanutButterJelly.fun",
    description: o.title,
    ...(o.seconds_left > 0 ? { timeout: o.seconds_left } : {}), // their window closes when the spot stops being held
    prefill: { email: session.user?.email || "" }, theme: { color: "#463721" }, handler: paid }).open();
}
