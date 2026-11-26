import AuthenticatedCockpit from '../components/cockpit/AuthenticatedCockpit.tsx';
import LocalCockpit from '../components/cockpit/LocalCockpit.tsx';
import { isLocalFixtureMode } from '../lib/ds-viewer/localMode.ts';

/** One route, two shells: local fixtures bypass Clerk entirely. */
export default function HomePage() {
  return isLocalFixtureMode() ? <LocalCockpit /> : <AuthenticatedCockpit />;
}
