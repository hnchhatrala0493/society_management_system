import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { motion, MotionConfig } from 'framer-motion';
import { Bell, Building2, CalendarDays, Check, ChevronDown, CirclePlay, CreditCard, House, LayoutDashboard, Menu, ScanLine, ShieldCheck, Smartphone, Sparkles, UsersRound, X } from 'lucide-react';
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import './style.css';
import './reference-layout.css';
import './premium.css';
import gate from './gate-preview.webp';
import residentScreen from './resident-preview.png';
import adminScreen from './admin-preview.png';
import superAdminScreen from './super-admin-preview.png';
import emblem from './myegate-favicon.png';
import fullLogo from './myegate-brand.png';
import { faq, features, plans, solutions } from './content';
import { analyticsConsent, campaign, track } from './marketing';
import pageMetadata from './page-metadata.json';
import { configAsset, loadPlatform, PlatformConfig, usePlatform, type LandingConfig } from './platform-config';
import { Comparison, Ecosystem, PlayStore, Security, WorkflowTour, playStoreUrl } from './showcase';

const BrochureForm = lazy(() => import('./brochure-form'));
const DemoForm = lazy(() => import('./demo-form'));
const siteName = 'MyEgate';
const adminUrl = import.meta.env.VITE_ADMIN_URL || 'https://societyadministrator.vercel.app/';
const routes = [
  ['/', 'Home'], ['/features', 'Features'], ['/solutions', 'Solutions'], ['/ai-assistant', 'AI Assistant'], ['/pricing', 'Pricing'], ['/about', 'About Us'],
] as const;
const legal = [['/privacy-policy', 'Privacy Policy'], ['/terms', 'Terms and Conditions']] as const;
const metadata: Partial<Record<string, readonly string[]>> = pageMetadata;
const previewTabs = [
  { label: 'Resident App', icon: Smartphone, heading: 'See who’s at your gate', copy: 'Review visitor requests, notices, and community events from the resident app.' },
  { label: 'Security Guard App', icon: ScanLine, heading: 'A clear workflow at every gate', copy: 'Capture arrivals, verify approval status, and review the gate register.' },
  { label: 'Society Admin Portal', icon: LayoutDashboard, heading: 'Your society at a glance', copy: 'View live dashboard summaries and manage the operations your role gives you access to.' },
  { label: 'Super Admin', icon: Building2, heading: 'Manage societies across the platform', copy: 'Review society status, administrator assignments, platform settings, and demo requests.' },
  { label: 'AI Society Assistant', icon: Sparkles, heading: 'Answers from society documents', copy: 'Preview planned assistance for policies, amenities, and other authorized information.' },
];

function DemoLink({ children = 'Book a Free Demo', className = 'btn primary' }: { children?: ReactNode; className?: string }) {
  if (usePlatform().demoEnabled === false) return null;
  return <Link className={className} to="/book-demo" onClick={() => track('demo_click')}>{children}</Link>;
}
function BrochureLink({ children, className = 'btn secondary' }: { children: ReactNode; className?: string }) {
  return <Link className={className} to="/request-brochure">{children}</Link>;
}
function Brand({ full = false }: { full?: boolean }) {
  const { branding, platformName = siteName } = usePlatform();
  const source = full ? branding?.primaryLogo : branding?.icon;
  return <Link className={full ? 'brand brand-full' : 'brand'} to="/" aria-label="MyEgate home">
    {full ? <img src={source ? configAsset(source) : fullLogo} alt={platformName} loading="lazy" /> :
      <><img src={source ? configAsset(source) : emblem} alt="" />{platformName === siteName ? <>My<span>Egate</span></> : platformName}</>}
  </Link>;
}
function Header() {
  const { pricingVisible } = usePlatform();
  const visibleRoutes = routes.filter(([path]) => pricingVisible !== false || path !== '/pricing');
  const mobile = useRef<HTMLDialogElement>(null);
  const { pathname } = useLocation();
  useEffect(() => { mobile.current?.close(); }, [pathname]);
  return <header className="header premium-header"><div className="container nav">
    <Brand /><nav aria-label="Main navigation" className="nav-links">{visibleRoutes.filter(([path]) => path !== '/ai-assistant' && path !== '/about').map(([path, label]) =>
      path === '/features' || path === '/solutions' ? <details key={path} className="nav-dropdown">
        <summary>{label}<ChevronDown size={14} /></summary><div>
          <NavLink to={path} onClick={event => event.currentTarget.closest('details')?.removeAttribute('open')}>All {label.toLowerCase()}</NavLink>
          {(path === '/features' ? features.slice(0, 4).map(item => item.title) : solutions.slice(0, 4).map(([name]) => name)).map((name, index) =>
            <Link key={name} to={path + '#item-' + index} onClick={event => event.currentTarget.closest('details')?.removeAttribute('open')}>{name}</Link>)}
        </div></details> : <NavLink key={path} to={path} end>{label}</NavLink>)}
      <Link to="/#how-it-works">How It Works</Link><Link to="/#reviews">Reviews</Link><Link to="/#faq">FAQ</Link>
    </nav>
    <div className="nav-actions"><a className="login-link" href={adminUrl}>Login</a><DemoLink className="btn header-start" /></div>
    <button className="icon-btn nav-toggle" aria-label="Open menu" onClick={() => mobile.current?.showModal()}><Menu /></button>
    <dialog ref={mobile} className="mobile-nav" aria-label="Mobile navigation"><div className="mobile-head"><Brand />
      <button className="icon-btn" aria-label="Close menu" onClick={() => mobile.current?.close()}><X /></button></div>
      <nav>{visibleRoutes.map(([path, label]) => <NavLink key={path} to={path} onClick={() => mobile.current?.close()}>{label}</NavLink>)}
        {[['/#how-it-works', 'How It Works'], ['/#reviews', 'Reviews'], ['/#faq', 'FAQ']].map(([path, label]) =>
          <Link key={path} to={path} onClick={() => mobile.current?.close()}>{label}</Link>)}
        <BrochureLink className="footer-link">Get Product Brochure</BrochureLink><a href={adminUrl}>Login</a><DemoLink /></nav>
    </dialog>
  </div></header>;
}
function ProductMockup({ variant = 0 }: { variant?: number }) {
  const preview = previewTabs[variant]!;
  const activity = variant === 4 ? ['Gym access policy', 'Resident handbook', 'Community bulletin'] : variant === 3 ? ['Society onboarding', 'Demo requests', 'Administrator assignments'] :
    variant === 1 ? ['Guest at main gate', 'Resident confirmation', 'Entry recorded'] : ['Visitor approval', 'Community notice', 'Maintenance request'];
  return <div className="mockup" aria-label={preview.label + ' illustrative preview'}>
    <div className="mock-bar"><span><i /><i /><i /></span><small>{preview.label}</small><span /></div>
    <div className="mock-body"><div className="mock-rail" aria-hidden="true"><LayoutDashboard /><UsersRound /><ShieldCheck /><CalendarDays /></div>
      <div className="mock-content"><span className="mock-caption">CONCEPT PREVIEW</span><b>{variant === 1 ? 'Gate register' : variant === 4 ? 'Society Assistant' : variant === 3 ? 'Platform overview' : 'Society overview'}</b>
        <div className="mock-stats">{(variant === 1 ? ['Expected arrivals', 'At the gate', 'Entry log'] : variant === 4 ? ['Gym policy', 'Help desk', 'Society notices'] : variant === 3 ? ['Societies', 'Administrators', 'Demo requests'] : ['Visitors', 'Residents', 'Notices']).map(label =>
          <div key={label}><span>{label}</span><i /></div>)}</div>
        <div className="mock-list"><b>{variant === 4 ? 'Sample knowledge sources' : 'Recent activity'}</b>{activity.map(label =>
          <div key={label}><span className="mock-dot" />{label}</div>)}</div>
      </div></div>
  </div>;
}
function DevicePair({ eager = false }: { eager?: boolean }) {
  const loading = eager ? 'eager' : 'lazy';
  return <figure className="device-pair">
    <div className="laptop-device"><div className="laptop-screen">
      <img src={adminScreen} alt="Society Admin dashboard using the local development society" width={1100} height={690} loading={loading} />
    </div><span className="laptop-base" /></div>
    <div className="resident-device"><img src={residentScreen} alt="Resident app home screen" width={390} height={844} loading={loading} /></div>
  </figure>;
}
function Hero() {
  const config = usePlatform();
  const video = useRef<HTMLDialogElement>(null);
  const [playing, setPlaying] = useState(false);
  const videoUrl = config.demoVideo || import.meta.env.VITE_DEMO_VIDEO_URL;
  return <section className="premium-hero">
    <div className="container hero-grid">
    <motion.div className="hero-copy" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
      {config.earlyAccess !== false && <span className="early-label"><Sparkles size={15} /> Early Access</span>}
      <h1>{config.heroHeading || <>Smarter Societies.<br /><em>Seamless Living.</em></>}</h1>
      <p>{config.heroDescription || 'Discover a smarter way to manage visitors, residents, security and everyday society operations with MyEgate.'}</p>
      <div className="actions"><DemoLink><CalendarDays size={17} /> Book a Free Demo</DemoLink>
        {videoUrl ? <button className="btn secondary" onClick={() => { setPlaying(true); track('video_view'); video.current?.showModal(); }}><CirclePlay size={17} />Watch Product Demo</button>
          : <Link className="btn secondary" to="/#product-tour"><CirclePlay size={17} />Explore Product Tour</Link>}</div>
      <ul className="hero-capabilities"><li><ShieldCheck />Visitor approvals</li><li><UsersRound />Resident communication</li></ul>
    </motion.div>
    <div className="premium-stage">
      <img className="stage-photo" src={config.heroImage ? configAsset(config.heroImage) : gate} alt="Entrance to a residential apartment community" fetchPriority="high" />
      <Link className="stage-device-link" to="/#product-tour" aria-label="Explore the resident app and dashboard"><DevicePair eager /></Link>
      <Link className="assistant-float" to="/#how-it-works"><Bell size={20} /><span><strong>Visitor approval</strong><small>Sample · Guest waiting at the main gate</small></span></Link>
    </div>
  </div>{videoUrl && <dialog ref={video} className="video-dialog" aria-label="Product demo" onClose={() => setPlaying(false)}>
    <button className="icon-btn" aria-label="Close video" onClick={() => video.current?.close()}><X /></button>
    {playing && <video controls autoPlay playsInline src={videoUrl} />}
  </dialog>}</section>;
}
function Section({ title, tag, copy, children, dark = false, id }: { title: string; tag?: string; copy?: string; children?: ReactNode; dark?: boolean; id?: string }) {
  return <section id={id} className={'section' + (dark ? ' dark' : '')}><div className="container">
    <motion.div className="section-head" initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }}>
      {tag && <span className="kicker">{tag}</span>}<h2>{title}</h2>{copy && <p>{copy}</p>}</motion.div>{children}</div></section>;
}
function ProductPreview() {
  const { search, hash } = useLocation();
  const product = new URLSearchParams(search).get('product');
  const requested = product !== null && /^[0-2]$/.test(product) ? Number(product) : 0;
  const [tab, setTab] = useState({ route: '', index: 0 });
  const route = search + hash;
  const selected = tab.route === route ? tab.index : requested;
  const setSelected = (index: number) => setTab({ route, index });
  const fullscreen = useRef<HTMLDialogElement>(null);
  const current = previewTabs[selected]!;
  const screenshot = selected === 0 ? residentScreen : selected === 2 ? adminScreen : selected === 3 ? superAdminScreen : undefined;
  const visual = screenshot ? <img className={selected === 0 ? 'tour-phone' : 'tour-dashboard'} src={screenshot} alt={current.label + ' development screenshot'} loading="lazy" /> : <ProductMockup variant={selected} />;
  return <Section title="Explore MyEgate from every role" tag="PRODUCT TOUR" id="product-tour">
    <div className="product-preview"><div className="tabs" role="tablist" aria-label="Product roles">{previewTabs.map(({ label, icon: Icon }, index) =>
      <button key={label} id={'preview-tab-' + index} type="button" role="tab" aria-selected={index === selected} aria-controls="preview-panel"
        tabIndex={index === selected ? 0 : -1} onClick={() => setSelected(index)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? previewTabs.length - 1 :
            (index + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) + previewTabs.length) % previewTabs.length;
          setSelected(next);
          document.getElementById('preview-tab-' + next)?.focus();
        }}><Icon size={17} />{label}</button>)}</div>
      <div className="preview-panel" role="tabpanel" id="preview-panel" aria-labelledby={'preview-tab-' + selected}><div><current.icon size={30} />
        <h3>{current.heading}</h3><p>{current.copy}</p>
        <p className="tour-caption">{screenshot ? 'Development screenshot' : 'Concept preview'}</p>
        <div className="actions"><button className="btn secondary" onClick={() => fullscreen.current?.showModal()}>View fullscreen</button>
          {selected === 4 ? <Link className="btn secondary" to="/ai-assistant">Try sample chat</Link> : <DemoLink className="btn primary">Request walkthrough</DemoLink>}</div>
      </div><div className="tour-visual">{visual}</div></div>
    </div>
    <dialog className="tour-dialog" ref={fullscreen} aria-label={current.label + ' fullscreen preview'}>
      <button className="icon-btn" aria-label="Close preview" onClick={() => fullscreen.current?.close()}><X /></button>
      {visual}
    </dialog>
  </Section>;
}
function FeatureSection() {
  return <Section title="Run the work that keeps your society moving" tag="FEATURES" id="features">
    <div className="features-grid">{features.map(({ title, copy, icon: Icon, planned }, index) => <article className="feature-card" id={'item-' + index} key={title}>
      <div className="feature-top"><span className="tile-icon"><Icon size={22} /></span>{planned && <span className="planned">In development</span>}</div>
      <h3>{title}</h3><p>{copy}</p></article>)}</div>
  </Section>;
}
function Workflow() {
  const steps = [['Register your society', Building2], ['Configure buildings, flats, and residents', LayoutDashboard],
    ['Invite residents and security guards', UsersRound], ['Manage society operations digitally', ShieldCheck]] as const;
  return <Section title="From setup to everyday operations" tag="HOW IT WORKS">
    <ol className="workflow">{steps.map(([label, Icon], index) => <motion.li key={label} initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }} transition={{ delay: index * 0.07 }}><Icon /><h3>{label}</h3></motion.li>)}</ol></Section>;
}
const questions = [
  ['What are the society parking rules?', 'Sample policy: residents park in their assigned space, and visitors use marked visitor bays after registering at the gate.'],
  ['What are the clubhouse timings?', 'Sample amenity policy: the clubhouse is open from 8 AM to 9 PM. Your society would set its own hours.'],
  ['How can I raise a complaint?', 'Example: open Maintenance, describe the issue, and submit a request to your society office.'],
  ['Are there any upcoming society events?', 'Example: your community bulletin would show upcoming events for your society. This demo has no live event records.'],
] as const;
function Assistant() {
  const [choice, select] = useState(0);
  return <Section title="Meet Your Intelligent Society Assistant" tag="IN DEVELOPMENT" dark>
    <div className="assistant-grid"><div><p>Ask a question about your community. The planned assistant would retrieve relevant society documents before drafting a response.</p>
      <ul className="check-list"><li><Check />RAG-powered answers from society policies</li><li><Check />Gujarati, Hindi and English planned</li><li><Check />Complaints, draft notices and maintenance assistance</li></ul></div>
      <div className="chat"><header><Sparkles size={20} /> Interactive demo <small>Sample responses</small></header>
        <div className="prompts">{questions.map(([question], index) => <button type="button" key={question} aria-pressed={choice === index}
          onClick={() => select(index)}>{question}</button>)}</div><p className="chat-answer" aria-live="polite">{questions[choice]?.[1]}</p></div></div>
  </Section>;
}
function Solutions() {
  const icons = [House, ShieldCheck, Building2, ScanLine, LayoutDashboard, UsersRound];
  return <Section title="Built around the people who manage communities" tag="SOLUTIONS" id="solutions"><div className="solutions-grid">
    {solutions.map(([name, copy], index) => {
      const Icon = icons[index]!;
      return <article className="solution-card" id={'item-' + index} key={name}><Icon size={25} /><h3>{name}</h3><p>{copy}</p><DemoLink className="btn secondary">Request a walkthrough</DemoLink></article>;
    })}</div></Section>;
}
function Video() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const config = usePlatform();
  const videoUrl = config.demoVideo || import.meta.env.VITE_DEMO_VIDEO_URL;
  return <><div className="video-frame"><img src={gate} alt="" loading="lazy" />
      {videoUrl ? <button className="video-cover-action" onClick={() => { setOpen(true); track('video_view'); dialog.current?.showModal(); }}><CirclePlay size={48} /><strong>See MyEgate in Action</strong><small>Play the product demo</small></button> :
      config.demoEnabled === false ? <Link to="/contact" className="video-cover-action"><strong>See MyEgate in Action</strong><small>Contact MyEgate</small></Link> :
        <DemoLink className="video-cover-action"><CalendarDays size={36} /><strong>See MyEgate in Action</strong><small>Book a live walkthrough</small></DemoLink>}</div>
    {videoUrl && <dialog ref={dialog} className="video-dialog" onClose={() => setOpen(false)} aria-label="Product video">
      <button className="icon-btn" aria-label="Close video" onClick={() => dialog.current?.close()}><X /></button>
      {open && <video controls autoPlay playsInline src={videoUrl} />}</dialog>}</>;
}
function Pricing({ home = false }: { home?: boolean }) {
  const config = usePlatform();
  const [annual, setAnnual] = useState(false);
  const discount = Math.min(99, Math.max(0, Number(import.meta.env.VITE_ANNUAL_DISCOUNT_PERCENT) || 0));
  const proposal = plans.map(plan => {
    const key = 'VITE_PRICE_' + plan.name.toUpperCase().replace(' ', '_');
    const override = import.meta.env[key];
    return { ...plan, price: plan.price !== null && /^\d+$/.test(override ?? '') ? Number(override) : plan.price };
  });
  if (config.pricingVisible === false) return home && config.earlyAccess !== false
    ? <section className="section"><div className="container"><EarlyAccess /></div></section> : null;
  return <section className="reference-pricing section"><div className="container"><div className="reference-pricing-head">
    <h2>Choose the <em>Right Plan</em> for Your Society</h2><p>Proposed early-access pricing. Prices exclude applicable GST. Confirm features and limits before subscribing.</p>
    <div className="billing-switch" aria-label="Billing period"><button aria-pressed={!annual} onClick={() => { setAnnual(false); track('pricing_monthly'); }}>Monthly</button>
      <button aria-pressed={annual} onClick={() => { setAnnual(true); track('pricing_yearly'); }}>Yearly</button></div></div>
    <div className={home ? 'pricing-with-pilot' : undefined}><div className="plan-grid">{proposal.map(plan => <article className={'plan' + (plan.name === 'AI Premium' ? ' featured' : '')} key={plan.name}>
      <h3>{plan.name}</h3><div className="price">{plan.price === null ? 'Custom' : '₹' + (annual ? Math.round(plan.price * 12 * (1 - discount / 100)) : plan.price).toLocaleString('en-IN')}
        {plan.price !== null && <small> / {annual ? 'year' : 'month'}</small>}</div>
      <ul className="check-list">{plan.features.map(feature => <li key={feature}><Check />{feature}{['AI Society Assistant', 'RAG knowledge base', 'Facility booking'].includes(feature) && <small className="plan-planned">Planned</small>}</li>)}</ul>{plan.price === null
        ? <Link className="btn secondary" to="/contact">Contact Sales</Link>
        : <DemoLink className={plan.name === 'AI Premium' ? 'btn primary' : 'btn secondary'}>Book a Demo</DemoLink>}
    </article>)}</div>{home && config.earlyAccess !== false && <EarlyAccess />}</div></div></section>;
}
function Why() {
  const benefits = [['More Security', 'Know who enters your society', ShieldCheck], ['Save Time', 'Coordinate daily society operations', CalendarDays],
    ['Happier Residents', 'Keep updates and support in one place', UsersRound], ['Cost Effective', 'Explore plans that fit your society', CreditCard]] as const;
  return <section className="reference-why"><div className="container why-columns"><div>
    <span className="kicker">WHY MYEGATE?</span><h2>Everything Your <em>Society Needs</em></h2>
    <p>Manage daily operations, coordinate access, and keep residents informed from one platform.</p>
    <ul className="check-list">{['Resident, guard, and administrator workspaces', 'Role-based access and visitor records', 'Planned AI grounded in society knowledge',
      'Tools for small and large communities'].map(item => <li key={item}><Check />{item}</li>)}</ul></div>
    <Video /><div className="benefit-cards">{benefits.map(([name, detail, Icon]) => <div key={name}><span><Icon size={24} /></span><div><strong>{name}</strong><p>{detail}</p></div></div>)}</div>
  </div></section>;
}
function FAQ() {
  return <Section id="faq" title="Frequently asked questions"><div className="faq">{faq.map(([question, answer]) => <details key={question}>
    <summary>{question}<ChevronDown size={18} /></summary><p>{answer}</p></details>)}</div></Section>;
}
function EarlyAccess() {
  return <aside className="pricing-pilot" id="early-access" aria-labelledby="pilot-heading">
      <span className="kicker">EARLY ACCESS</span>
      <h3 id="pilot-heading">Help shape the MyEgate pilot</h3>
      <p>Residential societies, builders, and security agencies can discuss joining during a walkthrough.</p>
      <DemoLink>Request a pilot walkthrough</DemoLink>
  </aside>;
}
function FinalCTA() {
  const config = usePlatform();
  return <section className="section final"><div className="container"><div><h2>Ready to Transform Your Society?</h2>
    <p>Explore a smarter approach to visitor management and society operations.</p></div>
    <div className="actions"><DemoLink />{config.earlyAccess !== false && <Link className="btn outline-light" to={config.demoEnabled === false ? '/contact' : '/book-demo?interest=early-access'} onClick={() => track('early_access_click')}>Request Early Access</Link>}<Link className="btn outline-light" to="/contact">Contact Sales</Link></div></div></section>;
}
function Booking({ source }: { source: Record<string, string> }) {
  const config = usePlatform();
  const benefits = ['Visitor entry and approval workflow', 'Resident and guard mobile applications', 'Society administration dashboard',
    'Personalized discussion of your requirements', 'Pricing consultation', 'No-obligation walkthrough'];
  const audiences = [['Residential Societies', 'Coordinate day-to-day society operations', Building2], ['Builders & Developers', 'Prepare communities for handover', House],
    ['Security Agencies', 'Organize visitor entry and approvals', ShieldCheck], ['Property Managers', 'Coordinate teams across properties', LayoutDashboard]] as const;
  return <div className="booking-reference">
    <section className="booking-hero"><img className="reference-backdrop" src={gate} alt="" fetchPriority="high" /><div className="container">
      <nav className="book-breadcrumb" aria-label="Breadcrumb"><Link to="/" aria-label="Home"><House size={15} /></Link><span>/</span><span aria-current="page">Book a Demo</span></nav>
      <span className="eyebrow"><Sparkles size={15} /> Book a Demo</span>
      <h1>See <em>MyEgate</em> in Action</h1><p>Experience how MyEgate aims to simplify society management, improve security and enhance the resident experience.</p>
    </div></section>
    <div className="container book-grid"><aside className="booking-benefits"><DevicePair /><h2>During the demo, you will see</h2>
      <ul className="check-list">{benefits.map(item => <li key={item}><Check />{item}</li>)}</ul>
      {config.earlyAccess !== false && <section className="early-access-note" aria-labelledby="early-access-title">
        <h3 id="early-access-title"><Sparkles size={16} /> Early access programme</h3>
        <p>Societies that book a demo now can join our early-access programme, with guided onboarding and priority input on upcoming features.</p>
        <p className="form-note">We use your details only to arrange the demo. They are never shown publicly.</p>
      </section>}</aside>
      {config.demoEnabled === false ? <div className="demo-form"><h2>Demo booking is temporarily unavailable</h2><Link className="btn secondary" to="/contact">Contact Us</Link></div> :
        <Suspense fallback={<div className="demo-form" role="status">Loading booking form…</div>}><DemoForm source={source} /></Suspense>}</div>
    <section className="container booking-audience"><h2>Built for Forward-Thinking Communities</h2>
      <div>{audiences.map(([title, copy, Icon]) => <article key={title}><Icon size={28} /><h3>{title}</h3><p>{copy}</p></article>)}</div></section>
    <aside className="container booking-contact"><div><h2>Have a quick question?</h2><p>Tell us what you’d like to know about MyEgate.</p></div>
      <Link to="/contact" className="btn secondary">Contact Us</Link></aside>
  </div>;
}
function Brochure({ source }: { source: Record<string, string> }) {
  return <div className="booking-reference brochure-request">
    <section className="booking-hero"><img className="reference-backdrop" src={gate} alt="" /><div className="container">
      <nav className="book-breadcrumb" aria-label="Breadcrumb"><Link to="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Product Brochure</span></nav>
      <h1>Discover <em>MyEgate</em> – Get Your Complete Product Brochure</h1>
      <p>Explore society management features, application previews, and onboarding in one guide.</p>
    </div></section>
    <div className="container book-grid"><aside className="booking-benefits"><DevicePair />
      <h2>Prefer a walkthrough?</h2><p>See the product in action and talk through your society’s needs.</p>
      <DemoLink>Book a Demo</DemoLink></aside>
      <Suspense fallback={<div className="demo-form" role="status">Loading brochure request form…</div>}>
        <BrochureForm source={source} demoLink={<DemoLink className="btn secondary">Book a Demo</DemoLink>} />
      </Suspense>
    </div>
  </div>;
}
function Contact() {
  const email = usePlatform().supportEmail || import.meta.env.VITE_CONTACT_EMAIL;
  return <Section title="Contact MyEgate" copy="Tell us what your society needs and what you’d like to see in a walkthrough."><div className="actions"><DemoLink /><BrochureLink>Request Product Details</BrochureLink>
    {email && <a className="btn secondary" href={'mailto:' + email}>{email}</a>}</div></Section>;
}
function Legal({ privacy }: { privacy?: boolean }) {
  return privacy ? <Section title="Privacy Policy"><div className="legal-copy"><p>When you request a demo, MyEgate collects your contact and organization details, selected interests, scheduling preferences, consent, and campaign tags you arrived with. We use this information to respond to your request and coordinate early access.</p>
    <p>Authorized platform administrators can access requests and record follow-up. For brochure requests, we use the information you submit to process your enquiry and send product information. Marketing updates require separate consent. Optional site analytics receive event names without form details.</p><p>To ask about your submitted information, use the contact options on this website or reply to your demo correspondence.</p><Link to="/contact">Contact MyEgate</Link></div></Section> :
    <Section title="Terms and Conditions"><div className="legal-copy"><p>This website introduces MyEgate and accepts requests for product demonstrations. Submitting a request does not create a paid subscription or guarantee a demo time.</p>
    <p>Early-access features and proposed prices may change. Demonstration responses are illustrative and may describe functionality still in development.</p><Link to="/contact">Contact MyEgate</Link></div></Section>;
}
function Footer() {
  const config = usePlatform();
  const linkedin = config.linkedin || import.meta.env.VITE_LINKEDIN_URL;
  const social = [['LinkedIn', linkedin], ['Instagram', import.meta.env.VITE_INSTAGRAM_URL], ['Facebook', import.meta.env.VITE_FACEBOOK_URL],
    ['YouTube', import.meta.env.VITE_YOUTUBE_URL], ['Google Play', playStoreUrl(import.meta.env.VITE_GOOGLE_PLAY_URL)]]
    .filter(([, url]) => typeof url === 'string' && URL.canParse(url) && new URL(url).protocol === 'https:');
  const [consent, setConsent] = useState(analyticsConsent);
  const refund = import.meta.env.VITE_REFUND_POLICY_URL;
  const refundPolicy = typeof refund === 'string' && URL.canParse(refund) && new URL(refund).protocol === 'https:' ? refund : undefined;
  return <footer className="footer"><div className="container"><div className="footer-grid"><div><Brand full /></div>
    <div><h3>Product</h3><Link to="/features">Features</Link><Link to="/?product=0#product-tour">Resident App</Link><Link to="/?product=1#product-tour">Security Guard App</Link><Link to="/?product=2#product-tour">Admin Portal</Link><Link to="/ai-assistant">AI Assistant</Link><BrochureLink className="footer-link">Download Product Guide</BrochureLink>{config.pricingVisible !== false && <Link to="/pricing">Pricing</Link>}</div>
    <div><h3>Solutions</h3>{[[0, 'Housing Societies'], [2, 'Builders'], [3, 'Security Agencies'], [5, 'Property Managers']].map(([index, label]) => <Link key={index} to={'/solutions#item-' + index}>{label}</Link>)}</div>
    <div><h3>Company</h3><Link to="/about">About Us</Link><Link to="/contact">Contact</Link><DemoLink className="footer-link" />
      {config.earlyAccess !== false && <Link to={config.demoEnabled === false ? '/contact' : '/book-demo?interest=early-access'} onClick={() => track('early_access_click')}>Early Access</Link>}{social.map(([name, url]) => <a key={name} href={url} onClick={() => { if (name === 'Google Play') track('google_play_click'); }}>{name}</a>)}</div>
    <div><h3>Legal</h3>{legal.map(([path, label]) => <Link key={path} to={path}>{label}</Link>)}{refundPolicy && <a href={refundPolicy}>Refund Policy</a>}</div></div>
    {import.meta.env.VITE_ANALYTICS_ENDPOINT && <div className="analytics-controls"><span>Optional analytics</span>
      <button type="button" aria-pressed={consent === 'allow'} onClick={() => setConsent(analyticsConsent('allow'))}>Allow</button>
      <button type="button" aria-pressed={consent === 'decline'} onClick={() => setConsent(analyticsConsent('decline'))}>Decline</button></div>}
    <p className="copyright">© {new Date().getFullYear()} {config.platformName || siteName}{config.footer && <><br />{config.footer}</>}</p></div></footer>;
}
function Site() {
  const { pathname, hash, search } = useLocation();
  const source = useRef(campaign(search));
  const [config, setConfig] = useState<LandingConfig>({});
  useEffect(() => {
    const controller = new AbortController();
    void loadPlatform(controller.signal).then(result => { if (!controller.signal.aborted) setConfig(result); }).catch(() => {});
    return () => controller.abort();
  }, [pathname]);
  useEffect(() => { Object.assign(source.current, campaign(search)); }, [search]);
  useEffect(() => {
    const route = pathname.replace(/\/+$/, '') || '/';
    const [defaultTitle, defaultDescription] = metadata[route] ?? ['Page unavailable', 'Find product information and demo booking on the MyEgate website.'];
    const pageTitle = route === '/' && config.seoTitle ? config.seoTitle : defaultTitle;
    const description = route === '/' && config.seoDescription ? config.seoDescription : defaultDescription;
    const title = pageTitle + ' | ' + (config.platformName || siteName);
    document.title = title;
    for (const [attribute, key, value] of [
      ['name', 'description', description], ['property', 'og:title', title], ['property', 'og:description', description],
      ['name', 'twitter:title', title], ['name', 'twitter:description', description],
    ]) {
      const element = document.head.querySelector(`meta[${attribute}="${key}"]`) ?? document.createElement('meta');
      element.setAttribute(attribute, key);
      element.setAttribute('content', value);
      if (!element.isConnected) document.head.append(element);
    }
    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const shareUrl = document.head.querySelector('meta[property="og:url"]');
    const origin = import.meta.env.VITE_SITE_URL;
    if (origin && metadata[route]) {
      const url = new URL(route, origin).href;
      const link = canonical ?? document.createElement('link');
      link.rel = 'canonical';
      link.href = url;
      if (!link.isConnected) document.head.append(link);
      const social = shareUrl ?? document.createElement('meta');
      social.setAttribute('property', 'og:url');
      social.setAttribute('content', url);
      if (!social.isConnected) document.head.append(social);
    } else {
      canonical?.remove();
      shareUrl?.remove();
    }
    if (hash) requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname, hash, config.platformName, config.seoDescription, config.seoTitle]);
  useEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link || !config.branding?.favicon) return;
    const fallback = link.href;
    link.href = configAsset(config.branding.favicon);
    return () => { link.href = fallback; };
  }, [config.branding?.favicon]);
  const socialImage = config.branding?.socialImage;
  useEffect(() => {
    if (!socialImage) return;
    const updated = ['property', 'name'].map((attribute, index) => {
      const key = index ? 'twitter:image' : 'og:image';
      const element = document.head.querySelector(`meta[${attribute}="${key}"]`) ?? document.createElement('meta');
      const created = !element.isConnected;
      const previous = element.getAttribute('content');
      element.setAttribute(attribute, key);
      element.setAttribute('content', new URL(configAsset(socialImage), window.location.href).href);
      if (created) document.head.append(element);
      return () => { if (created) element.remove(); else if (previous !== null) element.setAttribute('content', previous); };
    });
    return () => updated.forEach(restore => restore());
  }, [socialImage]);
  const palette = config.branding && { '--navy': config.branding.primaryColor, '--teal': config.branding.secondaryColor,
    '--cyan': config.branding.accentColor } as CSSProperties;
  return <PlatformConfig.Provider value={config}><div style={palette}><a className="skip" href="#main">Skip to content</a><Header />
  {config.maintenanceAnnouncement && <p className="platform-announcement" role="status">{config.maintenanceAnnouncement}</p>}
  <main id="main"><Routes>
  <Route path="/" element={<><Hero /><Ecosystem /><FeatureSection /><WorkflowTour /><ProductPreview /><Assistant /><Comparison /><Solutions /><PlayStore /><Pricing /><Security /><FAQ /><FinalCTA /></>} />
    <Route path="/features" element={<><FeatureSection /><ProductPreview /><FinalCTA /></>} />
    <Route path="/solutions" element={<><Solutions /><Workflow /><FinalCTA /></>} />
    <Route path="/ai-assistant" element={<><Assistant /><FinalCTA /></>} />
    <Route path="/pricing" element={config.pricingVisible === false ? <Contact /> : <><Pricing /><FAQ /><FinalCTA /></>} />
    <Route path="/about" element={<><Why /><FinalCTA /></>} /><Route path="/contact" element={<Contact />} />
    <Route path="/request-brochure" element={<Brochure source={source.current} />} />
    <Route path="/book-demo" element={<Booking source={source.current} />} />
    <Route path="/privacy-policy" element={<Legal privacy />} /><Route path="/terms" element={<Legal />} />
    <Route path="*" element={<Section title="Page unavailable"><Link to="/">Return to home</Link></Section>} />
  </Routes></main><Footer /></div></PlatformConfig.Provider>;
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><MotionConfig reducedMotion="user"><Site /></MotionConfig></BrowserRouter>);
