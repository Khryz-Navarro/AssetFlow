/**
 * Minimal CSInterface shim for AssetFlow.
 *
 * Implements the subset of Adobe's official CSInterface.js that this panel uses.
 * You can drop in the official file from
 * https://github.com/Adobe-CEP/CEP-Resources (CEP_11.x/CSInterface.js) instead;
 * the API surface used by main.js is identical.
 */
(function (global) {
  'use strict';

  var SystemPath = {
    USER_DATA: 'userData',
    COMMON_FILES: 'commonFiles',
    MY_DOCUMENTS: 'myDocuments',
    APPLICATION: 'application',
    EXTENSION: 'extension',
    HOST_APPLICATION: 'hostApplication'
  };

  function CSEvent(type, scope, appId, extensionId) {
    this.type = type;
    this.scope = scope;
    this.appId = appId;
    this.extensionId = extensionId;
    this.data = '';
  }

  function CSInterface() {}

  CSInterface.THEME_COLOR_CHANGED_EVENT = 'com.adobe.csxs.events.ThemeColorChanged';

  function cep() {
    if (!global.__adobe_cep__) {
      throw new Error('Not running inside a CEP host (window.__adobe_cep__ missing).');
    }
    return global.__adobe_cep__;
  }

  CSInterface.prototype.isInCEP = function () {
    return !!global.__adobe_cep__;
  };

  CSInterface.prototype.getHostEnvironment = function () {
    return JSON.parse(cep().getHostEnvironment());
  };

  CSInterface.prototype.getSystemPath = function (pathType) {
    var p = decodeURI(cep().getSystemPath(pathType));
    var isWin = navigator.platform.toLowerCase().indexOf('win') > -1;
    if (isWin) {
      p = p.replace('file:///', '');
    } else {
      p = p.replace('file://', '');
    }
    return p;
  };

  CSInterface.prototype.evalScript = function (script, callback) {
    if (callback === null || callback === undefined) {
      callback = function () {};
    }
    cep().evalScript(script, callback);
  };

  CSInterface.prototype.addEventListener = function (type, listener, obj) {
    cep().addEventListener(type, listener, obj);
  };

  CSInterface.prototype.removeEventListener = function (type, listener, obj) {
    cep().removeEventListener(type, listener, obj);
  };

  CSInterface.prototype.dispatchEvent = function (event) {
    if (typeof event.data === 'object') {
      event.data = JSON.stringify(event.data);
    }
    cep().dispatchEvent(event);
  };

  CSInterface.prototype.openURLInDefaultBrowser = function (url) {
    if (global.cep && global.cep.util && global.cep.util.openURLInDefaultBrowser) {
      return global.cep.util.openURLInDefaultBrowser(url);
    }
    global.open(url, '_blank');
  };

  CSInterface.prototype.getExtensionID = function () {
    return cep().getExtensionId();
  };

  global.SystemPath = SystemPath;
  global.CSEvent = CSEvent;
  global.CSInterface = CSInterface;
})(window);
