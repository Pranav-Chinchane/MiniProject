import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="stack">
      <h1>Page not found</h1>
      <p className="muted">
        This address does not match any page. <Link to="/console">Go to the console</Link>.
      </p>
    </div>
  );
}
