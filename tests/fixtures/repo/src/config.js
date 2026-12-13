// Fixture file used by tests/fixtures/repo — intentionally contains FAKE secrets
// so that devsecops.scan.secrets has something to detect. Nothing here is real.
export const awsAccessKeyId = 'AKIAIOSFODNN7EXAMPLE';
export const jwt =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkZpeHR1cmUifQ.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

const config = {
  password: 'SuperSecret123!',
  api_key: 'fixture-key-0123456789abcdef',
};

export default config;
