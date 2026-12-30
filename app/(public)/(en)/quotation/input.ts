// Reads the quotation request form, for the company's page and the CRM's.

const text = (form: FormData, k: string) =>
  String(form.get(k) ?? "").slice(0, 500);

export const requestInput = (form: FormData) => ({
  classCode: text(form, "classCode"),
  pax: Number(text(form, "pax")),
  idempotencyKey: text(form, "idempotencyKey"),
  copyTo: text(form, "copyTo"),
  contact: {
    fullName: text(form, "contactName"),
    email: text(form, "contactEmail"),
    phone: text(form, "contactPhone"),
  },
  billing: {
    companyName: text(form, "companyName"),
    registrationNo: text(form, "registrationNo"),
    tin: text(form, "tin"),
    sstNo: text(form, "sstNo"),
    street: text(form, "street"),
    postcode: text(form, "postcode"),
    city: text(form, "city"),
    state: text(form, "state"),
    billingEmail: text(form, "billingEmail"),
  },
});

export const attendeesInput = (form: FormData) =>
  Array.from(
    { length: Math.min(Number(form.get("pax")) || 0, 1000) },
    (_, i) => ({
      fullName: text(form, `fullName_${i}`),
      email: text(form, `email_${i}`),
      phone: text(form, `phone_${i}`),
    }),
  );

// The contact's fields are named apart from the company's on the form.
export const contactFields = (fields: Record<string, string> = {}) => {
  const rename: Record<string, string> = {
    fullName: "contactName",
    email: "contactEmail",
    phone: "contactPhone",
  };
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [rename[k] ?? k, v]),
  );
};
