import {installNodeEnv} from './api/nodeEnv';
import {ResizeObserverMock} from './mocks/resizeObserver';

installNodeEnv();

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// The CRM gates fail closed: until the CRM confirms the session no chat opens, and a read-only role hides every write.
// Upstream's tests know nothing of the CRM, so they run as a signed-in agent with no restrictions, which is upstream's
// behaviour; a test of a gate mocks the store over this.
vi.mock('@stores/crmRole', async(importOriginal) => ({
  ...await importOriginal<typeof import('@stores/crmRole')>(),
  useIsCrmLoggedIn: () => () => true,
  default: () => () => true,
  useIsCrmReadOnly: () => () => false
}));

// Peek mode (on by default) holds every read in a customer's chat until an agent claims it; upstream reads at once.
vi.mock('@lib/agentReadMode', async(importOriginal) => {
  const original = (await importOriginal<typeof import('@lib/agentReadMode')>()).default;
  return {default: Object.assign(Object.create(Object.getPrototypeOf(original)), original, {isEnabled: () => false})};
});
