exports.workspace = {
  getConfiguration() {
    return {
      get() {
        return undefined;
      },
      async update() {
        return undefined;
      }
    };
  }
};

exports.window = {
  async showErrorMessage() {
    return undefined;
  },
  async showWarningMessage() {
    return undefined;
  },
  async showInformationMessage() {
    return undefined;
  },
  async showOpenDialog() {
    return undefined;
  }
};

exports.commands = {
  registerCommand() {
    return { dispose() {} };
  }
};

exports.ConfigurationTarget = { Global: 1 };
exports.ViewColumn = { One: 1 };

exports.EventEmitter = class EventEmitter {
  event() {
    return { dispose() {} };
  }
};
