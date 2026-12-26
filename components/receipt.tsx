export type Preview = {
  restaurant: { name: string }; items: { dish_id: string; name: string; quantity: number; line_total: number }[]; total: number; eta_minutes: number;
  delivery_address: string; safety_receipt: { check: string; status: "pass" | "warn" | "fail"; detail: string }[];
};
const WORD = { pass: "OK", warn: "NOTE", fail: "STOP" };

export function Receipt({ preview }: { preview: Preview }) {
  return (
    <section className="receipt" aria-label="Order preview">
      <h3>{preview.restaurant.name}</h3>
      <ul>{preview.items.map((i) => <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></li>)}</ul>
      <p className="sum"><span>Total</span><span>₹{preview.total}</span></p>
      <p className="where">About {preview.eta_minutes} minutes to {preview.delivery_address}</p>
      <dl>{preview.safety_receipt.map((c) => <div key={c.check} className={c.status}><dt>{WORD[c.status]}</dt><dd>{c.detail}</dd></div>)}</dl>
    </section>
  );
}
