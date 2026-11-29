const Module = require('module');
const path = require('path');

const originalLoad = Module._load;
Module._load = function loadWithVscodeMock(request, parent, isMain) {
  if (request === 'vscode') {
    return require(path.join(__dirname, 'vscode-mock.cjs'));
  }
  return originalLoad.call(this, request, parent, isMain);
};
