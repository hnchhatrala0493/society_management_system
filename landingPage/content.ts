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
  { name: 'Starter', price: 499, features: ['Up to 50 flats', 'Visitor management', 'Resident and guard applications', 'Basic reports'] },
  { name: 'Professional', price: 999, features: ['Up to 150 flats', 'All Starter features', 'Complaints and notices', 'Maintenance management', 'Facility booking'] },
  { name: 'AI Premium', price: 1999, features: ['Up to 300 flats', 'All Professional features', 'AI Society Assistant', 'RAG knowledge base', 'Advanced reports'] },
  { name: 'Enterprise', price: null, features: ['Custom requirements', 'Multi-society management', 'Dedicated support'] },
];

export const faq = [
  ['What is MyEgate?', 'MyEgate brings visitor management, resident communication, and society administration together. The Society Assistant is planned.'],
  ['Who can use MyEgate?', 'Residential societies, gated communities, builders, security teams, and property managers can ask to join the early-access program.'],
  ['How does visitor approval work?', 'A guard can record a visitor request and an authorized resident can approve or decline it before entry.'],
  ['Is there a mobile application?', 'MyEgate includes mobile experiences for residents and security guards. We can show the available workflows during your demo.'],
  ['How is society data protected?', 'Role-based permissions and society-scoped records give authorized users access to their assigned society.'],
  ['What are the subscription charges?', 'Proposed early-access plans start at ₹499 per month. Pricing and plan features are subject to confirmation.'],
  ['How can I book a demo?', 'Use Book a Free Demo, share your society details, and tell us what you want to see. You’ll receive a request reference on submission.'],
] as const;
