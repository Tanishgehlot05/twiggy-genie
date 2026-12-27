/** Sentences the app itself says, in the script the user wrote in. */
export const inHindi = (text: string) => /[\u0900-\u097F]/.test(text);

const EN = {
  yesPrompt: "Reply yes to order, or tell me what to change.",
  again: (total: number) => `This order is ₹${total}, which is above ₹2,000. Please confirm once more: reply yes to place it, or tell me what to change.`,
  placed: (r: string, min: number) => `Order placed with ${r}. It should take about ${min} minutes. I'll post updates here.`,
  fresh: "Nothing was ordered. Here is a fresh preview. Reply yes to order.",
  notOrdered: "No problem, nothing was ordered. Your cart is saved. What would you like to change?",
  interrupted: "Sorry, I was interrupted before I could finish. Please send that again in a minute.",
  ideas: (list: string) => `Here are some dishes that are safe for you: ${list}. Which one should I add?`,
  at: (dish: string, r: string, price: number) => `${dish} from ${r} (₹${price})`,
  unclear: "Sorry, I could not work that out. Could you tell me the dish or type of food you want?",
};
const HI: typeof EN = {
  yesPrompt: "ऑर्डर करने के लिए हाँ लिखें, या बताएँ क्या बदलना है।",
  again: (total) => `यह ऑर्डर ₹${total} का है, जो ₹2,000 से ज़्यादा है। एक बार फिर पक्का करें: ऑर्डर करने के लिए हाँ लिखें, या बताएँ क्या बदलना है।`,
  placed: (r, min) => `${r} पर ऑर्डर हो गया। करीब ${min} मिनट लगेंगे। अपडेट यहीं मिलते रहेंगे।`,
  fresh: "अभी कुछ ऑर्डर नहीं हुआ। यह नया प्रीव्यू है। ऑर्डर करने के लिए हाँ लिखें।",
  notOrdered: "कोई बात नहीं, कुछ ऑर्डर नहीं हुआ। आपका कार्ट सुरक्षित है। क्या बदलना है?",
  interrupted: "माफ़ कीजिए, मैं पूरा नहीं कर पाई। एक मिनट बाद फिर से भेजें।",
  ideas: (list) => `ये डिश आपके लिए सुरक्षित हैं: ${list}। इनमें से कौन सी जोड़ूँ?`,
  at: (dish, r, price) => `${r} से ${dish} (₹${price})`,
  unclear: "माफ़ कीजिए, मैं समझ नहीं पाई। कौन सी डिश या किस तरह का खाना चाहिए?",
};
export const phrases = (hindi: boolean) => (hindi ? HI : EN);
export const YES_PROMPTS = [EN.yesPrompt, HI.yesPrompt];
