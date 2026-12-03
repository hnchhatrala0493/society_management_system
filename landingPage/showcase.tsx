import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Building2, Check, ClipboardList, FileText, KeyRound, LayoutDashboard, LockKeyhole, ScanLine, ShieldCheck, Smartphone, Star, UsersRound } from 'lucide-react';
import resident from './resident-preview.png';
import dashboard from './admin-preview.png';
import playBadge from './google-play-badge.png';
import { usePlatform } from './platform-config';
import { track } from './marketing';

const products = [
  { name: 'Resident App', copy: 'Keep everyday society activity close at hand.', icon: Smartphone, image: resident,
    features: ['Visitor approvals and guest invitations', 'Society notices and complaints', 'Maintenance tracking and planned AI assistance'] },
  { name: 'Security Guard App', copy: 'Review gate workflows in the isolated guard preview.', icon: ScanLine,
    features: ['Digital registration and check-in / check-out', 'Resident approval status', 'Delivery management and visitor history'] },
  { name: 'Society Admin Portal', copy: 'Run society operations from one workspace.', icon: LayoutDashboard, image: dashboard,
    features: ['Societies, flats and resident management', 'Visitor monitoring and complaints', 'Maintenance and operational reports'] },
] as const;

export function GuardPreview() {
  return <div className="guard-preview" aria-label="Security guard concept preview">
    <span>Concept preview</span><strong>Main gate</strong><small>Visitor register</small>
    <div><UsersRound size={17} /> Guest at gate</div><div><Bell size={17} /> Approval pending</div><div><Check size={17} /> Entry history</div>
  </div>;
}

export function Ecosystem() {
  return <section className="section ecosystem" id="ecosystem"><div className="container">
    <header className="section-head"><span className="kicker">THE MYEGATE ECOSYSTEM</span><h2>One community. Three connected experiences.</h2></header>
    <div className="product-cards">{products.map(({ name, copy, icon: Icon, features, ...product }, index) => <article key={name}>
      <div className={'product-card-image product-image-' + index}>{'image' in product
        ? <img src={product.image} alt={name + ' development screenshot'} loading="lazy" /> : <GuardPreview />}</div>
      <div className="product-card-copy"><Icon size={23} /><h3>{name}</h3><p>{copy}</p>
        <ul>{features.map(feature => <li key={feature}><Check size={16} />{feature}</li>)}</ul>
        <Link className="btn secondary" to={'/?product=' + index + '#product-tour'}>Learn More</Link></div>
    </article>)}</div>
  </div></section>;
}

const steps = [
  { title: 'Register a visitor', copy: 'At the main gate, a guard records the visit and selects the flat to notify.', icon: ScanLine, status: 'Visitor recorded', detail: 'Main gate · Sample visit' },
  { title: 'Notify the resident', copy: 'The resident receives a request with the details needed to make a decision.', icon: Bell, status: 'New visitor request', detail: 'Resident notification · Sample' },
  { title: 'Approve or decline', copy: 'The resident reviews the request. The gate team sees the approval or rejection.', icon: Check, status: 'Visitor approved', detail: 'Resident decision · Sample' },
  { title: 'Monitor activity', copy: 'Authorized society admins can review visitor activity for their assigned society.', icon: LayoutDashboard, status: 'Activity recorded', detail: 'Society dashboard · Sample' },
];

export function WorkflowTour() {
  const [active, setActive] = useState(0);
  const step = steps[active]!;
  return <section className="section workflow-section" id="how-it-works"><div className="container">
    <header className="section-head"><span className="kicker">HOW IT WORKS</span><h2>Follow a visit from gate to dashboard</h2></header>
    <div className="workflow-layout"><ol>{steps.map(({ title, icon: Icon }, index) => <li key={title}>
      <button type="button" aria-pressed={active === index} onClick={() => setActive(index)}><Icon size={20} /><span>{title}</span></button></li>)}</ol>
      <div className="workflow-scene" aria-live="polite"><div><h3>{step.title}</h3><p>{step.copy}</p></div>
        <div className="workflow-phone" key={step.title}><step.icon size={31} /><b>{step.status}</b><span>{step.detail}</span></div>
      </div>
    </div>
  </div></section>;
}

export function Comparison() {
  const pairs = [['Paper visitor registers', 'Digital visitor records'], ['Manual visitor approval', 'Mobile approval'],
    ['Manual complaint tracking', 'Digital helpdesk'], ['Printed notices', 'Digital announcements'],
    ['Scattered records', 'Centralized dashboard'], ['Manual reporting', 'Digital analytics']];
  return <section className="section comparison-section"><div className="container"><header className="section-head"><h2>From paper records to connected operations</h2></header>
    <table className="compare-table"><thead><tr><th scope="col">Traditional management</th><th scope="col">MyEgate</th></tr></thead><tbody>
      {pairs.map(([before, after]) => <tr key={before}><td><FileText size={17} />{before}</td><td><Check size={17} />{after}</td></tr>)}
    </tbody></table></div></section>;
}

export function Security() {
  const items = [
    ['OTP authentication', 'Available in the documented authentication flows.', KeyRound],
    ['Role and society permissions', 'Portal permissions are checked server-side for the active society.', ShieldCheck],
    ['Audit records', 'The portal records successful sign-ins and selected administration actions.', ClipboardList],
    ['Privacy controls', 'See how information from requests is handled in our privacy policy.', LockKeyhole],
  ] as const;
  return <section className="section"><div className="container"><header className="section-head"><h2>Security and privacy</h2></header>
    <div className="security-grid">{items.map(([title, description, Icon]) => <article key={title}><Icon size={23} /><h3>{title}</h3><p>{description}</p></article>)}</div>
    <div className="actions"><Link to="/privacy-policy" className="btn secondary">Read the Privacy Policy</Link></div>
  </div></section>;
}

export function playStoreUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.origin === 'https://play.google.com' && url.pathname === '/store/apps/details' && url.searchParams.get('id') ? url.href : undefined;
  } catch { return undefined; }
}

type Review = { name: string; text: string; rating: number; date: string; source: string };
function configuredReviews(value: string | undefined, listing: string | undefined): Review[] {
  if (!listing) return [];
  try {
    const rows: unknown = JSON.parse(value ?? '[]');
    if (!Array.isArray(rows)) return [];
    const appId = new URL(listing).searchParams.get('id');
    return rows.filter((row): row is Review => {
      if (!row || typeof row.name !== 'string' || !row.name.trim() ||
        typeof row.text !== 'string' || !row.text.trim() || !Number.isInteger(row.rating) || row.rating < 1 || row.rating > 5 ||
        typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || typeof row.source !== 'string') return false;
      const source = playStoreUrl(row.source);
      return Boolean(source && new URL(source).searchParams.get('id') === appId);
    });
  } catch { return []; }
}

export function PlayStore() {
  const listing = playStoreUrl(import.meta.env.VITE_GOOGLE_PLAY_URL);
  const reviews = configuredReviews(import.meta.env.VITE_GOOGLE_PLAY_REVIEWS, listing);
  const [index, setIndex] = useState(0);
  const current = reviews[index];
  const config = usePlatform();
  const rating = Number(import.meta.env.VITE_GOOGLE_PLAY_RATING);
  const count = Number(import.meta.env.VITE_GOOGLE_PLAY_REVIEW_COUNT);
  return <section className="section store-section" id="reviews"><div className="container store-layout">
    <div><Building2 size={27} /><h2>{listing ? 'Find MyEgate on Google Play' : 'Coming Soon on Google Play'}</h2>
      <p>{listing ? 'Explore the app listing and read reviews on Google Play.' : 'Explore the resident app and guard concept while the store listing is being prepared.'}</p>
      {listing && ((rating >= 1 && rating <= 5) || (Number.isSafeInteger(count) && count > 0)) && <p>
        {rating >= 1 && rating <= 5 && <strong>{rating.toFixed(1)} / 5</strong>}{Number.isSafeInteger(count) && count > 0 && <> · {count.toLocaleString('en-IN')} reviews</>}</p>}
      <div className="actions">{listing ? <a className="play-badge" href={listing} onClick={() => track('google_play_click')}>
        <img src={playBadge} alt="Get it on Google Play" width={178} loading="lazy" /></a>
        : config.earlyAccess !== false && <Link className="btn primary" to={config.demoEnabled === false ? '/contact' : '/book-demo?interest=early-access'} onClick={() => track('early_access_click')}>Request Early Access</Link>}
        {listing && <a className="btn secondary" href={listing + '#reviews'} onClick={() => track('google_play_click')}>Read More Reviews</a>}</div>
      {current && <article className="store-review" aria-live="polite"><div aria-label={current.rating + ' stars'} className="review-stars">
        {Array.from({ length: current.rating }, (_, star) => <Star key={star} size={17} fill="currentColor" />)}</div>
        <blockquote>{current.text}</blockquote><strong>{current.name}</strong> · <time dateTime={current.date}>{current.date}</time>
        <p><a href={current.source}>Review source on Google Play</a></p>
        {reviews.length > 1 && <div className="actions"><button className="btn secondary" onClick={() => setIndex((index + reviews.length - 1) % reviews.length)}>Previous review</button>
          <button className="btn secondary" onClick={() => setIndex((index + 1) % reviews.length)}>Next review</button></div>}
      </article>}
    </div>
    <div className="store-previews"><img src={resident} alt="Resident app development screenshot" loading="lazy" /><GuardPreview /></div>
  </div></section>;
}
