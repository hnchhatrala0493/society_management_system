export type Field = { key: string; label: string; type?: 'number' | 'date' | 'boolean' | 'email' | 'url' | 'textarea' | 'time' | 'tel'; options?: readonly string[]; required?: boolean; step?: string };
export const basic: Field[] = [
  { key: 'name', label: 'Society name', required: true },
  { key: 'type', label: 'Society type', options: ['APARTMENT', 'RESIDENTIAL_COMPLEX', 'BUNGALOW_SOCIETY', 'VILLA_COMMUNITY', 'TOWNSHIP', 'ROW_HOUSE_SOCIETY', 'OTHER', 'GATED_COMMUNITY', 'COOPERATIVE'] },
  { key: 'registrationNumber', label: 'Registration number' }, { key: 'registrationDate', label: 'Registration date', type: 'date' },
  { key: 'establishmentYear', label: 'Establishment year', type: 'number' }, { key: 'email', label: 'Email', type: 'email' },
  { key: 'contact', label: 'Contact (+country code)' }, { key: 'alternateContact', label: 'Alternate contact (+country code)' },
  { key: 'website', label: 'Website (HTTPS)', type: 'url' }, { key: 'description', label: 'Description', type: 'textarea' },
];
export const contact: Field[] = [
  { key: 'officeMobile', label: 'Society office mobile (+country code)', type: 'tel' },
  { key: 'officeEmail', label: 'Society office email', type: 'email' },
  { key: 'emergencyMobile', label: 'Emergency contact (+country code)', type: 'tel' },
  { key: 'securityMobile', label: 'Security gate contact (+country code)', type: 'tel' },
  { key: 'website', label: 'Society website (HTTPS)', type: 'url' },
  { key: 'officeOpeningTime', label: 'Office opening time', type: 'time' },
  { key: 'officeClosingTime', label: 'Office closing time', type: 'time' },
];
export const address: Field[] = [
  { key: 'line1', label: 'Address line 1' }, { key: 'line2', label: 'Address line 2' },
  { key: 'landmark', label: 'Landmark' }, { key: 'area', label: 'Area' }, { key: 'city', label: 'City' },
  { key: 'district', label: 'District' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country code (e.g. IN)' },
  { key: 'postalCode', label: 'PIN / postal code' }, { key: 'timezone', label: 'IANA timezone (e.g. Asia/Kolkata)' },
  { key: 'latitude', label: 'Latitude', type: 'number', step: 'any' }, { key: 'longitude', label: 'Longitude', type: 'number', step: 'any' },
];
export const infra: Field[] = [{ key: 'entryGates', label: 'Entry gates', type: 'number' }, { key: 'exitGates', label: 'Exit gates', type: 'number' },
  { key: 'parkingSlots', label: 'Resident parking slots', type: 'number' }, { key: 'visitorParking', label: 'Visitor parking slots', type: 'number' }];
export const blockFields: Field[] = [
  { key: 'code', label: 'Block code', required: true }, { key: 'name', label: 'Block or wing name', required: true },
  { key: 'floors', label: 'Residential floors', type: 'number', required: true }, { key: 'flatsPerFloor', label: 'Flats per floor', type: 'number', required: true },
  { key: 'numbering', label: 'Numbering pattern', options: ['COMPACT', 'DASHED'] },
  { key: 'flatType', label: 'Flat type' }, { key: 'basementFloors', label: 'Basement floors', type: 'number' }, { key: 'lifts', label: 'Lifts', type: 'number' },
];
export const office: Field[] = [{ key: 'officeContact', label: 'Office contact (+country code)' }, { key: 'workingHours', label: 'Working hours' }];
export const positions = ['ADMINISTRATOR', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'MANAGER', 'MEMBER'] as const;
export const security: Field[] = [
  { key: 'visitorApproval', label: 'Require visitor approval', type: 'boolean' }, { key: 'qrPasses', label: 'Allow QR passes', type: 'boolean' },
  { key: 'deliveryApproval', label: 'Require delivery approval', type: 'boolean' }, { key: 'dailyHelp', label: 'Daily help access', type: 'boolean' },
  { key: 'sos', label: 'Emergency SOS', type: 'boolean' }, { key: 'securityContact', label: 'Security contact (+country code)' },
];
export const billing: Field[] = [
  { key: 'cycle', label: 'Billing cycle', options: ['MONTHLY', 'QUARTERLY', 'YEARLY'] },
  { key: 'calculation', label: 'Maintenance calculation', options: ['FLAT_RATE', 'AREA_BASED'] },
  { key: 'chargeMinor', label: 'Maintenance charge (minor units)', type: 'number' }, { key: 'dueDay', label: 'Due day (1–28)', type: 'number' },
  { key: 'lateFeeMinor', label: 'Late fee (minor units)', type: 'number' }, { key: 'currency', label: 'Currency (e.g. INR)' },
  { key: 'financialYearStartMonth', label: 'Financial year start month (1–12)', type: 'number' },
  { key: 'invoicePrefix', label: 'Invoice prefix' }, { key: 'receiptPrefix', label: 'Receipt prefix' },
  { key: 'onlinePaymentsRequested', label: 'Request online payments configuration', type: 'boolean' },
];
export const branding: Field[] = [{ key: 'logo', label: 'Logo URL (HTTPS)', type: 'url' }, { key: 'cover', label: 'Cover URL (HTTPS)', type: 'url' }];
export const modules = [
  ['visitors', 'Visitors'], ['deliveries', 'Deliveries'], ['dailyHelp', 'Daily Help'], ['parking', 'Vehicles and Parking'],
  ['maintenance', 'Maintenance'], ['notices', 'Notices'], ['amenities', 'Amenities'], ['billing', 'Billing'],
  ['events', 'Community Events'], ['helpdesk', 'Helpdesk'], ['emergency', 'Emergency SOS'], ['reports', 'Reports'],
] as const;
