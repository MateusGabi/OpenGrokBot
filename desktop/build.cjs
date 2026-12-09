// Build the Windows installer from an isolated staging directory.
//
// electron-builder unpacks Electron into <output>/win-unpacked.tmp and then replaces
// <output>/win-unpacked via rename. On Windows, anything holding a handle to a file
// inside that tree (editor file watchers, search indexers, antivirus, a file preview)
// makes the rename fail with EPERM/EBUSY and the copy+delete fallback fail on unlink
// of resources/default_app.asar. Staging in a fresh temp dir keeps those files out of
// watched folders; only the finished installer is copied back into release/.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { build } = require('electron-builder');

const projectDir = path.resolve(__dirname, '..');
const finalOutput = path.join(projectDir, 'release');
const stagingOutput = path.join(
  os.tmpdir(),
  `opengrokbot-build-${process.pid}-${Date.now().toString(36)}`,
);

// electron-builder reads WIN_CSC_LINK (or CSC_LINK) for the certificate and
// WIN_CSC_KEY_PASSWORD (or CSC_KEY_PASSWORD) for its password. Keeping them in
// the environment means no secret ever lands in package.json or in the repo.
// CI supplies no certificate today (MGM-186): the installer ships unsigned by
// decision, and the SmartScreen warning is expected. The auto-detect stays so
// the certificate purchased in MGM-187 can be plugged in without touching the
// rest of the pipeline; forceCodeSigning then turns a broken certificate into
// a failed build instead of a silently unsigned installer.
function windowsSigningConfig() {
  const hasCertificate = Boolean(process.env.WIN_CSC_LINK || process.env.CSC_LINK);
  console.log(
    hasCertificate
      ? 'Windows code signing: enabled (certificate read from the environment)'
      : 'Windows code signing: disabled (no certificate in the environment)',
  );
  return {
    signAndEditExecutable: true,
    forceCodeSigning: hasCertificate,
    signtoolOptions: {
      // Windows no longer accepts SHA-1 for code signing; SHA-256 only.
      signingHashAlgorithms: ['sha256'],
    },
  };
}

async function publishArtifacts() {
  const entries = await fs.readdir(stagingOutput, { withFileTypes: true });
  const artifacts = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.startsWith('.') &&
        !entry.name.startsWith('win-unpacked'),
    )
    .map((entry) => entry.name);

  if (artifacts.length === 0) {
    throw new Error(`electron-builder produced no artifacts in ${stagingOutput}`);
  }

  await fs.mkdir(finalOutput, { recursive: true });
  for (const name of artifacts) {
    const destination = path.join(finalOutput, name);
    await fs.copyFile(path.join(stagingOutput, name), destination);
    console.log(`artifact: ${destination}`);
  }
}

async function main() {
  try {
    await build({
      win: ['nsis'],
      projectDir,
      // CI sets CI=true, which makes electron-builder try to publish to GitHub on
      // its own. That needs a token and aborts before publishArtifacts() runs;
      // the release workflow owns publishing via `gh release create`.
      publish: 'never',
      config: {
        directories: { output: stagingOutput },
        win: windowsSigningConfig(),
      },
    });
    await publishArtifacts();
  } finally {
    // Best effort: a leftover temp dir is harmless and must not fail the build.
    await fs.rm(stagingOutput, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

module.exports = { windowsSigningConfig };

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
