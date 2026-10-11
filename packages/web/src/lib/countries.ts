/** The tour countries: where the seed venues are (data/venues.json), by code and by name. */
export const COUNTRY_NAMES: Record<string, string> = {
  DE: "Germany",
  AT: "Austria",
  FR: "France",
  PL: "Poland",
  CZ: "Czechia",
  BE: "Belgium",
  NL: "Netherlands",
  CH: "Switzerland",
  SK: "Slovakia",
  HU: "Hungary",
  IT: "Italy",
  SI: "Slovenia",
  ES: "Spain",
  DK: "Denmark",
};

export const TOUR_COUNTRIES = Object.keys(COUNTRY_NAMES);

/** "Germany, Austria and France" */
export function countryList(codes: string[] = TOUR_COUNTRIES): string {
  const names = codes.map((c) => COUNTRY_NAMES[c] ?? c);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
}
