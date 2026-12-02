export const DEFAULT_COMPANY_INFO = {
    name: "Liv Well Research Labs",
    tagline: "Direct Manufacturer of Ultra-Pure Reconstitution Solutions & Research Peptides",
    addressLine1: "1348 SW 8th St",
    cityStateZip: "Pompano Beach, FL 33069, USA",
    city: "Pompano Beach",
    state: "FL",
    zip: "33069",
    country: "US",
    email: "sales@livwellresearchlabs.com",
    phone: "1-800-423-8002",
    website: "https://livwellresearchlabs.com",
    logoUrl: "/favicon.png",
};

export const DEFAULT_SHIPPER = {
    name: DEFAULT_COMPANY_INFO.name,
    phone: DEFAULT_COMPANY_INFO.phone,
    address: {
        line1: DEFAULT_COMPANY_INFO.addressLine1,
        city: DEFAULT_COMPANY_INFO.city,
        state: DEFAULT_COMPANY_INFO.state,
        zip: DEFAULT_COMPANY_INFO.zip,
        country: DEFAULT_COMPANY_INFO.country,
    }
};