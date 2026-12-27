import type { User } from "@/lib/services/users";

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const DIETS = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Everything"]];
const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]];
const ALLERGENS = [["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["egg", "Egg"], ["shellfish", "Shellfish"], ["fish", "Fish"]];

export function ProfileFields({ user }: { user?: User }) {
  return (
    <>
      <label>Name<input name="name" defaultValue={user?.name} autoComplete="name" maxLength={80} required /></label>
      <label>Address<input name="address" defaultValue={user?.address} autoComplete="street-address" maxLength={200} required /></label>
      <div className="pair">
        <label>City<select name="city" defaultValue={user?.city ?? "Bengaluru"}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Usual budget (₹)<input name="budget" type="number" min={1} max={100000} defaultValue={user?.budget ?? 500} required /></label>
      </div>
      <label>Diet<select name="diet" defaultValue={user?.diet ?? "veg"}>{DIETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <fieldset><legend>Veg-only days</legend>
        {DAYS.map(([v, l]) => <label key={v} className="chip"><input type="checkbox" name="vegDays" value={v} defaultChecked={user?.vegDays.includes(v)} />{l}</label>)}
      </fieldset>
      <fieldset><legend>Allergies</legend>
        {ALLERGENS.map(([v, l]) => <label key={v} className="chip"><input type="checkbox" name="allergens" value={v} defaultChecked={user?.allergens.includes(v)} />{l}</label>)}
      </fieldset>
      <label>Never show me (separate with commas)<input name="dislikes" defaultValue={user?.dislikes.join(", ").replaceAll("_", " ")} maxLength={300} placeholder="onion, garlic" /></label>
    </>
  );
}
export function readProfile(form: HTMLFormElement) {
  const f = new FormData(form);
  return { name: f.get("name"), address: f.get("address"), city: f.get("city"), diet: f.get("diet"), budget: Number(f.get("budget")), allergens: f.getAll("allergens"), vegDays: f.getAll("vegDays"), dislikes: String(f.get("dislikes") ?? "").split(",").map((s) => s.trim()).filter(Boolean) };
}
