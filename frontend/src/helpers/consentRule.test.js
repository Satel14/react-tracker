import { mayCountUnasked } from "./consentRule";

// Written out here a second time on purpose: a country that falls off the list
// is not an error anywhere, its visitors are just not asked any more.
const EEA = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV",
  "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
];

it.each([...EEA, "GB", "CH"])("a visitor from %s is asked first", (country) => {
  expect(mayCountUnasked(country)).toBe(false);
});

// Réunion is France, Åland is Finland; the edge names them by their own codes.
it.each(["RE", "GP", "MQ", "GF", "YT", "MF", "AX"])("so is a visitor from %s, which is a part of the EU", (country) => {
  expect(mayCountUnasked(country)).toBe(false);
});

// XX is Cloudflare's code for "not known", T1 is Tor.
it.each([undefined, null, "", "XX", "T1", "de", "USA"])("a country that is not known (%s) counts as ask", (country) => {
  expect(mayCountUnasked(country)).toBe(false);
});

it.each(["UA", "US", "TR", "TH", "CA", "RS"])("a visitor from %s is not asked", (country) => {
  expect(mayCountUnasked(country)).toBe(true);
});
