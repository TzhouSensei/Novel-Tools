const overrideableFunctions = new WeakSet();

export function createOverrideable(original) {
    if (typeof original !== "function") {
        throw new TypeError("The original implementation must be a function.");
    }

    const overrides = [];
    let invoking = false;

    function callable(...args) {
        if (invoking) {
            throw new RangeError(
                "Synchronous recursive calls to an overrideable function are not allowed.",
            );
        }

        const override = overrides[overrides.length - 1];
        invoking = true;
        try {
            if (override && override.withOriginal) {
                return Reflect.apply(override.implementation, this, [
                    original,
                    ...args,
                ]);
            }
            return Reflect.apply(
                override ? override.implementation : original,
                this,
                args,
            );
        } finally {
            invoking = false;
        }
    }

    Object.defineProperties(callable, {
        name: { value: original.name, configurable: true },
        length: { value: original.length, configurable: true },
        original: { value: original },
        override: {
            value(implementation, options = {}) {
                if (
                    typeof implementation !== "function" ||
                    implementation === callable
                ) {
                    throw new TypeError(
                        "The override implementation must be a different function.",
                    );
                }
                if (
                    options === null ||
                    typeof options !== "object" ||
                    (Object.hasOwn(options, "withOriginal") &&
                        typeof options.withOriginal !== "boolean")
                ) {
                    throw new TypeError("Override options must be an object.");
                }

                const layer = {
                    implementation,
                    withOriginal: options.withOriginal === true,
                };
                overrides.push(layer);

                return function removeOverride() {
                    const index = overrides.indexOf(layer);
                    if (index === -1) return false;
                    overrides.splice(index, 1);
                    return true;
                };
            },
        },
        restore: {
            value() {
                overrides.length = 0;
                return callable;
            },
        },
    });

    overrideableFunctions.add(callable);
    return callable;
}

export function isOverrideable(value) {
    return typeof value === "function" && overrideableFunctions.has(value);
}
