const base = require('@httparchive/jest-config');
module.exports = {
  ...base,
  collectCoverageFrom: [...base.collectCoverageFrom, '!e2e/**'],
};
