const fs = require('fs');
const path = require('path');

exports.default = async function (context) {
    const sourcePluginsDir = path.join(context.packager.projectDir, 'plugins');
    if (!fs.existsSync(sourcePluginsDir)) return;

    const resourcesDir = context.electronPlatformName === 'darwin'
        ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
        : path.join(context.appOutDir, 'resources');

    const targetPluginsDir = path.join(resourcesDir, 'plugins');

    function copyEmptyDirs(src, dest) {
        if (!fs.existsSync(dest)) {
            fs.mkdirSync(dest, { recursive: true });
        }
        const entries = fs.readdirSync(src, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory()) {
                copyEmptyDirs(path.join(src, entry.name), path.join(dest, entry.name));
            }
        }
    }

    copyEmptyDirs(sourcePluginsDir, targetPluginsDir);
};
