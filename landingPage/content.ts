import { Bell, Building2, CalendarDays, CarFront, ChartNoAxesCombined, CircleCheck, ClipboardList, CreditCard, Languages, ShieldCheck, Sparkles, UsersRound } from 'lucide-react';

export const features = [
  { title: 'Digital Visitor Management', copy: 'Keep a digital record of who arrives and when.', icon: ShieldCheck },
  { title: 'Real-Time Visitor Approval', copy: 'Let residents review visitor requests before entry.', icon: CircleCheck },
  { title: 'Resident Management', copy: 'Organize flats, owners, tenants, and resident approvals.', icon: UsersRound },
  { title: 'Security Guard Management', copy: 'Give guard teams a dedicated workspace for gate operations.', icon: ClipboardList },
  { title: 'Society Notices', copy: 'Share important updates in one place.', icon: Bell },
  { title: 'Complaint Management', copy: 'Keep track of maintenance requests and their status.', icon: Building2 },
  { title: 'Maintenance and Billing', copy: 'A planned workspace for maintenance dues and billing workflows.', icon: CreditCard, planned: true },
  { title: 'Vehicle and Parking Management', copy: 'Review registered vehicles and configure parking spaces.', icon: CarFront },
  { title: 'Facility Booking', copy: 'Planned resident booking for shared spaces.', icon: CalendarDays, planned: true },
  { title: 'Reports and Analytics', copy: 'Review visitor activity, occupancy, and operational totals.', icon: ChartNoAxesCombined },
  { title: 'AI Society Assistant', copy: 'Planned answers grounded in society documents and policies.', icon: Sparkles, planned: true },
  { title: 'Multilingual Support', copy: 'Planned language options for more accessible communication.', icon: Languages, planned: true },
];

export const solutions = [
  ['Residential Societies', 'Help committees, residents, and guards work from the same records.'],
  ['Gated Communities', 'Coordinate visitor approvals and entry records across your gates.'],
  ['Builders and Developers', 'Set up buildings and flats before handing over society operations.'],
  ['Security Agencies', 'Give guard teams clear entry workflows and defined access.'],
  ['Commercial Buildings', 'Explore digital visitor entry and building announcements for your premises.'],
  ['Property Management Companies', 'Organize society teams and records across properties.'],
] as const;

export const plans = [
  { name: 'Starter', price: 499, features: ['Up to 50 flats', 'Visitor management', 'Resident and guard applications', 'Basic reports', 'AI usage not included'] },
  { name: 'Professional', price: 999, features: ['Up to 150 flats', 'All Starter features', 'Complaints and notices', 'Maintenance management', 'Facility booking', 'AI usage not included'] },
  { name: 'AI Premium', price: 1999, features: ['Up to 300 flats', 'All Professional features', 'AI Society Assistant', 'RAG knowledge base', 'Advanced reports', 'AI usage limit to be confirmed'] },
];

export const faq = [
  ['What is MyEgate?', 'MyEgate brings visitor management, resident communication, and society administration together. The Society Assistant is planned.'],
  ['Who can use MyEgate?', 'Residential societies, gated communities, builders, security teams, and property managers can ask to join the early-access program.'],
  ['Is MyEgate suitable for small societies?', 'The proposed Starter plan is designed for societies of up to 50 flats. A demo can help determine which workflows suit your community.'],
  ['How does visitor approval work?', 'A guard can record a visitor request and an authorized resident can approve or decline it before entry.'],
  ['Is the mobile app available on Google Play?', 'Check the Google Play section for availability or request early access if a listing is not configured.'],
  ['Can security guards use the application?', 'The guard app is available as an isolated preview. Gate workflows can be demonstrated during a walkthrough.'],
  ['Does MyEgate support multiple languages?', 'Gujarati, Hindi and English are planned for the Society Assistant.'],
  ['How is society data protected?', 'Role-based permissions and society-scoped records give authorized users access to their assigned society.'],
  ['What are the subscription charges?', 'Proposed early-access plans start at ₹499 per month. Pricing and plan features are subject to confirmation.'],
  ['Can I request a free demonstration?', 'Use Book a Free Demo to share your details. You’ll receive a request reference when it is saved, and the team can follow up to schedule the walkthrough.'],
  ['Is AI assistance available?', 'The Society Assistant is in development. The interactive preview uses sample answers.'],
] as const;
