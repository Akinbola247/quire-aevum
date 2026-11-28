// Multipage app. Hash routing so every deep link and refresh works on GitHub Pages static hosting
// (e.g. /#/inbox/abc or /#/vendors/3), with no server rewrites needed.
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, type JSX } from 'react';
import { AppProvider } from './state/app';
import { Layout, SiteLayout } from './components/Layout';
import { Landing } from './screens/Landing';
import { Desk } from './screens/Desk';
import { Inbox } from './screens/Inbox';
import { InboxDoc } from './screens/InboxDoc';
import { Review } from './screens/Review';
import { Approve } from './screens/Approve';
import { Settlement } from './screens/Settlement';
import { SettlementBatch } from './screens/SettlementBatch';
import { Reconcile } from './screens/Reconcile';
import { Mandates } from './screens/Mandates';
import { Vendors } from './screens/Vendors';
import { VendorDetail } from './screens/VendorDetail';
import { Audit } from './screens/Audit';
import { Docs } from './screens/Docs';
import { Settings } from './screens/Settings';
import { NotFound } from './screens/NotFound';

const TITLES: [RegExp, string][] = [
  [/^\/$/, 'Quire · the AP desk that can’t be talked into paying the wrong person'],
  [/^\/desk/, 'Desk'],
  [/^\/inbox\/./, 'Document'],
  [/^\/inbox/, 'Inbox'],
  [/^\/review/, 'Review'],
  [/^\/approve/, 'Approve'],
  [/^\/settlement\/./, 'Batch'],
  [/^\/settlement/, 'Settlement'],
  [/^\/reconcile/, 'Reconcile'],
  [/^\/mandates/, 'Mandates'],
  [/^\/vendors\/./, 'Vendor'],
  [/^\/vendors/, 'Vendors'],
  [/^\/audit/, 'Audit trail'],
  [/^\/docs/, 'Docs'],
  [/^\/settings/, 'Settings'],
];

function TitleAndScroll() {
  const { pathname } = useLocation();
  useEffect(() => {
    const t = TITLES.find(([rx]) => rx.test(pathname))?.[1] ?? 'Quire';
    document.title = t.startsWith('Quire') ? t : `${t} · Quire`;
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

const app = (el: JSX.Element) => <Layout>{el}</Layout>;
const site = (el: JSX.Element) => <SiteLayout>{el}</SiteLayout>;

export default function App() {
  return (
    <AppProvider>
      <HashRouter>
        <TitleAndScroll />
        <Routes>
          <Route path="/" element={site(<Landing />)} />
          <Route path="/docs" element={site(<Docs />)} />
          <Route path="/desk" element={app(<Desk />)} />
          <Route path="/inbox" element={app(<Inbox />)} />
          <Route path="/inbox/:docId" element={app(<InboxDoc />)} />
          <Route path="/review" element={app(<Review />)} />
          <Route path="/approve" element={app(<Approve />)} />
          <Route path="/settlement" element={app(<Settlement />)} />
          <Route path="/settlement/:batchId" element={app(<SettlementBatch />)} />
          <Route path="/reconcile" element={app(<Reconcile />)} />
          <Route path="/mandates" element={app(<Mandates />)} />
          <Route path="/vendors" element={app(<Vendors />)} />
          <Route path="/vendors/:agentId" element={app(<VendorDetail />)} />
          <Route path="/audit" element={app(<Audit />)} />
          <Route path="/settings" element={app(<Settings />)} />
          <Route path="*" element={site(<NotFound />)} />
        </Routes>
      </HashRouter>
    </AppProvider>
  );
}
