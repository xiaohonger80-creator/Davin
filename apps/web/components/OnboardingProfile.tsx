"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { saveOnboarding } from "@/app/actions";

const USES = [
  ["business", "🛍️", "ហាង / អាជីវកម្ម", "Shop / business"],
  ["creator", "📱", "អ្នកបង្កើតមាតិកា", "Content creator"],
  ["teacher", "🎓", "គ្រូ / សាលា", "Teacher / school"],
  ["farmer", "🌾", "កសិករ / សហគមន៍", "Farmer / co-op"],
  ["ngo", "🤝", "អង្គការ", "NGO"],
  ["agency", "🏢", "ភ្នាក់ងារ", "Agency"],
  ["other", "✨", "ផ្សេងៗ", "Other"],
] as const;

/** Onboarding steps 1–2 on one phone-friendly form. */
export function OnboardingProfile({ l }: { l: "km" | "en" }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(saveOnboarding, undefined);
  useEffect(() => {
    if (state?.ok) router.push("/onboarding?step=3");
  }, [state, router]);
  const k = (km: string, en: string) => (l === "km" ? km : en);
  return (
    <form action={action} className="space-y-6">
      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 font-bold">{k("ភាសាចំណុចប្រទាក់", "Interface language")}</legend>
        <div className="flex gap-3">
          {(["km", "en"] as const).map((v) => (
            <label key={v} className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-line p-3 has-[:checked]:border-primary">
              <input type="radio" name="locale" value={v} defaultChecked={v === l} /> {v === "km" ? "ខ្មែរ" : "English"}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 font-bold">{k("តើអ្នកបង្កើតវីដេអូសម្រាប់អ្វី?", "What do you make videos for?")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {USES.map(([v, icon, km, en], i) => (
            <label key={v} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line p-3 text-sm has-[:checked]:border-primary">
              <input type="radio" name="useCase" value={v} defaultChecked={i === 0} required /> <span aria-hidden>{icon}</span> {k(km, en)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 font-bold">{k("ម៉ាករបស់អ្នក (ស្រេចចិត្ត)", "Your brand (optional)")}</legend>
        <p className="text-sm text-muted">{k("Davin នឹងចងចាំ ហើយប្រើក្នុងវីដេអូរបស់អ្នក។", "Davin remembers this and uses it in your videos.")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-sm sm:col-span-1">
            <span className="text-muted">{k("ឈ្មោះ", "Name")}</span>
            <input name="brandName" className="input" maxLength={80} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted">{k("ពណ៌", "Colour")}</span>
            <input name="brandColor" type="color" defaultValue="#7c3aed" className="input h-10 p-1" />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted">{k("ពុម្ពអក្សរ", "Font")}</span>
            <select name="brandFont" className="input" defaultValue="Kantumruy Pro">
              {["Kantumruy Pro", "Noto Sans Khmer", "Battambang", "Moul", "Inter"].map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
        </div>
      </fieldset>
      {state?.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
      <button className="btn btn-primary w-full py-3" disabled={pending}>{k("បន្ទាប់ →", "Next →")}</button>
    </form>
  );
}
