/**
 * Who runs greenroomtours.com: the Impressum and the privacy policy read their
 * operator details from here. Fill in the real ones (a person or a company);
 * until name, address and email are set, both pages say the details are
 * being added instead of showing blanks.
 */
export const OPERATOR = {
  /** Legal name: a person, or the company with its legal form. */
  name: "",
  /** Postal address (no P.O. box), one line per entry. */
  address: [] as string[],
  /** Contact and privacy requests. */
  email: "",
  /** Optional: phone, the company's representative, register entry, VAT id. */
  phone: "",
  representative: "",
  register: "",
  vatId: "",
};

export const OPERATOR_COMPLETE = !!(OPERATOR.name && OPERATOR.address.length && OPERATOR.email);

/** Shown at the bottom of the privacy policy. */
export const PRIVACY_UPDATED = "14 December 2026";
