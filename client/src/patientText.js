// Patient-facing UI text. Clinical lines come from the server; this is only screen chrome.
// DEMO translations, needs native-speaker review before real use.
export const PATIENT_TEXT = {
  en: {
    today: "Today's medicines", allDone: "All done for today.",
    status: { upcoming: "upcoming", pending: "pending", taken: "taken", missed: "missed", later: "later" },
    play: "Hear", done: "Done", later15: "Later (15 min)", timeFor: (n) => `Time for ${n}`,
    listening: "Listening… say “done” when you have taken it.",
    afterFood: "after food", beforeFood: "before food",
    noVoice: (l) => `This device has no ${l} voice, so it reads out in English.`,
    hear: "Hear doctor's instructions", readText: "Read them", nextVisitOn: (d) => `Next visit: ${d}`,
    hello: (n) => `Hello ${n}`, notYet: "Your doctor hasn’t released any instructions yet. They will appear here after your visit.",
    caregiver: (n) => `Caregiver view (read-only) for ${n}`,
  },
  te: {
    today: "ఈరోజు మందులు", allDone: "ఈరోజుకి అన్నీ వేసుకున్నారు.",
    status: { upcoming: "రాబోతోంది", pending: "వేచి ఉంది", taken: "వేసుకున్నారు", missed: "మిస్ అయింది", later: "తర్వాత" },
    play: "వినండి", done: "వేసుకున్నాను", later15: "తర్వాత (15 నిమి)", timeFor: (n) => `${n} వేసుకునే సమయం`,
    listening: "వింటున్నాను… వేసుకున్నాక “done” అనండి.",
    afterFood: "భోజనం తర్వాత", beforeFood: "భోజనానికి ముందు",
    noVoice: (l) => `ఈ పరికరంలో ${l} వాయిస్ లేదు, కాబట్టి ఇంగ్లీష్‌లో చదువుతుంది.`,
    hear: "డాక్టర్ సూచనలు వినండి", readText: "చదవండి", nextVisitOn: (d) => `తదుపరి సందర్శన: ${d}`,
    hello: (n) => `నమస్కారం ${n}`, notYet: "మీ డాక్టర్ ఇంకా సూచనలు విడుదల చేయలేదు. మీ సందర్శన తర్వాత అవి ఇక్కడ కనిపిస్తాయి.",
    caregiver: (n) => `${n} కోసం సంరక్షకుని వీక్షణ (చదవడానికి మాత్రమే)`,
  },
  hi: {
    today: "आज की दवाइयाँ", allDone: "आज की सभी दवाइयाँ ले ली गईं।",
    status: { upcoming: "आने वाली", pending: "बाकी", taken: "ली गई", missed: "छूट गई", later: "बाद में" },
    play: "सुनें", done: "ले ली", later15: "बाद में (15 मिनट)", timeFor: (n) => `${n} लेने का समय`,
    listening: "सुन रहा हूँ… लेने के बाद “done” बोलें।",
    afterFood: "खाने के बाद", beforeFood: "खाने से पहले",
    noVoice: (l) => `इस डिवाइस में ${l} आवाज़ नहीं है, इसलिए यह अंग्रेज़ी में पढ़ेगा।`,
    hear: "डॉक्टर के निर्देश सुनें", readText: "पढ़ें", nextVisitOn: (d) => `अगली मुलाक़ात: ${d}`,
    hello: (n) => `नमस्ते ${n}`, notYet: "आपके डॉक्टर ने अभी तक निर्देश जारी नहीं किए हैं। आपकी मुलाक़ात के बाद वे यहाँ दिखेंगे।",
    caregiver: (n) => `${n} के लिए देखभालकर्ता दृश्य (केवल पढ़ने के लिए)`,
  },
  ur: {
    today: "آج کی دوائیں", allDone: "آج کی سب دوائیں لے لی گئیں۔",
    status: { upcoming: "آنے والی", pending: "باقی", taken: "لے لی", missed: "چھوٹ گئی", later: "بعد میں" },
    play: "سنیں", done: "لے لی", later15: "بعد میں (15 منٹ)", timeFor: (n) => `${n} لینے کا وقت`,
    listening: "سن رہا ہوں… لینے کے بعد “done” کہیں۔",
    afterFood: "کھانے کے بعد", beforeFood: "کھانے سے پہلے",
    noVoice: (l) => `اس آلے میں ${l} آواز موجود نہیں، اس لیے یہ انگریزی میں پڑھے گا۔`,
    hear: "ڈاکٹر کی ہدایات سنیں", readText: "پڑھیں", nextVisitOn: (d) => `اگلی ملاقات: ${d}`,
    hello: (n) => `السلام علیکم ${n}`, notYet: "آپ کے ڈاکٹر نے ابھی تک ہدایات جاری نہیں کیں۔ آپ کی ملاقات کے بعد وہ یہاں نظر آئیں گی۔",
    caregiver: (n) => `${n} کے لیے نگہداشت کنندہ کا منظر (صرف پڑھنے کے لیے)`,
  },
};

export const patientText = (lang) => PATIENT_TEXT[lang] || PATIENT_TEXT.en;
