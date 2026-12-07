// LIC HFL VYOM (emapp.lichousing.com/vyom) — the lender's valuation portal.
// Attaching the case's "LIC VYOM files" works now. Filling the form's boxes needs the field list of VYOM's valuation
// form (seen after login), so `fields` is empty until that form is mapped.
export const vyom = {
  name: 'LIC VYOM',
  key: 'vyom',
  pending: true, // form filling not mapped yet
  match: (url) => /lichousing\.com\/vyom/i.test(url),
  fields: () => [],
};
