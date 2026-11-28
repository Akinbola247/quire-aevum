import { Link } from 'react-router-dom';
import { Stamp } from '../components/ui';

export function NotFound() {
  return (
    <section className="band">
      <div className="site-inner stack" style={{ gap: 16, alignItems: 'flex-start' }}>
        <Stamp kind="held" big>
          Not on file
        </Stamp>
        <h1>This page is not in the ledger.</h1>
        <p className="lede">The link may be from an older version of Quire.</p>
        <div className="row">
          <Link className="btn accent" to="/desk">
            Go to the desk
          </Link>
          <Link className="btn ghost" to="/">
            Home
          </Link>
        </div>
      </div>
    </section>
  );
}
