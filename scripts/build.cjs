const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const emailTemplatesSourceDir = path.join(projectRoot, 'src', 'modules', 'email', 'templates');
const emailTemplatesDistDir = path.join(distDir, 'modules', 'email', 'templates');
const jobPostingFontsSourceDir = path.join(projectRoot, 'src', 'modules', 'job-postings', 'fonts');
const jobPostingFontsDistDir = path.join(distDir, 'modules', 'job-postings', 'fonts');

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function removeDir(target) {
  await fs.rm(target, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}

async function cleanupDist() {
  try {
    await removeDir(distDir);
    return;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return;
    }
  }

  const parkedDir = path.join(projectRoot, `dist.stale-${Date.now()}`);
  await fs.rename(distDir, parkedDir);

  try {
    await removeDir(parkedDir);
  } catch (error) {
    console.warn(`Warning: delayed cleanup for ${path.basename(parkedDir)}: ${error.message}`);
    await sleep(500);
    await removeDir(parkedDir);
  }
}

async function copyDir(sourceDir, targetDir) {
  await fs.mkdir(targetDir, { recursive: true });
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name);

    if (entry.isDirectory()) {
      await copyDir(sourcePath, targetPath);
      continue;
    }

    if (entry.isFile()) {
      await fs.copyFile(sourcePath, targetPath);
    }
  }
}

async function copyOptionalDir(sourceDir, targetDir, label) {
  try {
    await copyDir(sourceDir, targetDir);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      console.warn(`Warning: ${label} were not found to copy into dist`);
      return;
    }
    throw error;
  }
}

async function copyBuildAssets() {
  await copyOptionalDir(emailTemplatesSourceDir, emailTemplatesDistDir, 'email template assets');
  await copyOptionalDir(jobPostingFontsSourceDir, jobPostingFontsDistDir, 'job posting font files');
}

async function runBuild() {
  const nestCliPath = require.resolve('@nestjs/cli/bin/nest.js', {
    paths: [projectRoot],
  });

  await cleanupDist();

  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [nestCliPath, 'build'], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: process.env,
    });

    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          signal
            ? `nest build terminated by signal ${signal}`
            : `nest build exited with code ${code ?? 'unknown'}`,
        ),
      );
    });

    child.on('error', reject);
  });

  await copyBuildAssets();
}

runBuild().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
