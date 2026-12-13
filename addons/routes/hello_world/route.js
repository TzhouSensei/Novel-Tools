/**
 * SPA route registration for the Hello World sample plugin.
 * Keep this module declarative: register routes only.
 */
export function register(api) {
    api.register([
        {
            path: "home",
            title: "Hello World",
            desc: "A minimal example plugin page.",
            frame: "addons/custom/hello_world/index.html",
            nav: "plugin/hello_world"
        }
    ]);
}
