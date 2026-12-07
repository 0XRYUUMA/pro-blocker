(() => {
  const createStub = () => ({
    setOption() {
      return this;
    },
    check() {
      return false;
    },
    emitEvent() {
      return this;
    },
    clearEvent() {
      return this;
    },
    on(detected, fn) {
      if (!detected && typeof fn === "function") {
        setTimeout(() => {
          try {
            fn();
          } catch {
            // Ignore callback errors
          }
        }, 0);
      }
      return this;
    },
    onDetected() {
      return this;
    },
    onNotDetected(fn) {
      return this.on(false, fn);
    },
  });

  function FakeAdBlock() {
    return createStub();
  }

  window.FuckAdBlock = window.FuckAdBlock || FakeAdBlock;
  window.BlockAdBlock = window.BlockAdBlock || FakeAdBlock;
  window.fuckAdBlock = window.fuckAdBlock || createStub();
  window.blockAdBlock = window.blockAdBlock || createStub();
})();
