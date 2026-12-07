/** Realistic fictional next-of-kin names, picked by a stable hash of the passenger's name so reruns do not change them. */
const NOK_FULL = ["Chidinma Okeke", "Babatunde Adeyemi", "Ngozi Eze", "Hauwa Abdullahi", "Emeka Nwosu", "Folasade Ogunleye", "Ibrahim Danjuma", "Blessing Udoh", "Tunde Bakare", "Amaka Obi", "Segun Adebayo", "Zainab Musa"];
export const nokNameFor = (name: string) => NOK_FULL[[...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % NOK_FULL.length]!;
