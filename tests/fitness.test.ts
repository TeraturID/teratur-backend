import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateOpenApiDocument } from '../src/docs/openapi.js';

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (full.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('Fitness Functions: Architecture, Runtime & Production Safety', () => {
  const srcDir = resolve(process.cwd(), 'src');
  const allSrcFiles = walkTsFiles(srcDir);

  it('Layering: *.routes.ts tidak mengimpor db/client atau db/schema secara langsung', () => {
    const routeFiles = allSrcFiles.filter((f) => f.endsWith('.routes.ts'));
    expect(routeFiles.length).toBeGreaterThan(0);

    for (const file of routeFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} tidak boleh impor db/client`).not.toMatch(/from\s+['"].*db\/client/);
      expect(content, `${file} tidak boleh impor db/schema`).not.toMatch(/from\s+['"].*db\/schema/);
    }
  });

  it('Layering: *.repo.ts tidak mengimpor hono atau middleware HTTP', () => {
    const repoFiles = allSrcFiles.filter((f) => f.endsWith('.repo.ts'));
    expect(repoFiles.length).toBeGreaterThan(0);

    for (const file of repoFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} tidak boleh impor hono`).not.toMatch(/from\s+['"]hono/);
      expect(
        content,
        `${file} tidak boleh impor HTTP middleware handler`
      ).not.toMatch(/from\s+['"].*middleware\/(?!errorHandler)/);
    }
  });

  it('Layering: src/lib/* tidak mengimpor src/modules/* (bebas circular dependency ke modul domain)', () => {
    const libFiles = walkTsFiles(join(srcDir, 'lib'));
    expect(libFiles.length).toBeGreaterThan(0);

    for (const file of libFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} tidak boleh impor modules/`).not.toMatch(/from\s+['"].*modules\//);
    }
  });

  it('Workers Compatibility: runtime src/ (kecuali CLI migrate/seed) bebas node:fs, node:sqlite, dan express', () => {
    const runtimeFiles = allSrcFiles.filter(
      (f) => !f.endsWith('db/migrate.ts') && !f.endsWith('db/seed.ts') && !f.endsWith('types/express.d.ts')
    );

    for (const file of runtimeFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} memakai node:fs`).not.toMatch(/from\s+['"]node:fs['"]/);
      expect(content, `${file} memakai node:sqlite`).not.toMatch(/from\s+['"]node:sqlite['"]/);
      expect(content, `${file} memakai express`).not.toMatch(/from\s+['"]express['"]/);
    }
  });

  it('Production Safety: wrangler.jsonc top-level vars aman (NODE_ENV=production, SEED_DEMO=false, ENABLE_API_DOCS=false)', () => {
    const raw = readFileSync(resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    // Hapus komentar // sebelum parse sederhana atau cek key-value
    const stripped = raw.replace(/^\s*\/\/.*$/gm, '');
    const parsed = JSON.parse(stripped);

    expect(parsed.compatibility_flags).toContain('nodejs_compat');
    expect(parsed.vars?.NODE_ENV).toBe('production');
    expect(parsed.vars?.SEED_DEMO).toBe('false');
    expect(parsed.vars?.ENABLE_API_DOCS).toBe('false');
  });

  it('Migrations & Budget: file migrasi SQL tidak kosong dan ukuran OpenAPI JSON < 512 KB', () => {
    const migrationsDir = resolve(process.cwd(), 'drizzle/migrations');
    const sqlFiles = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    expect(sqlFiles.length).toBeGreaterThan(0);

    for (const f of sqlFiles) {
      const sqlContent = readFileSync(join(migrationsDir, f), 'utf8').trim();
      expect(sqlContent.length, `${f} kosong`).toBeGreaterThan(0);
    }

    const openApiSizeBytes = Buffer.byteLength(JSON.stringify(generateOpenApiDocument()), 'utf8');
    expect(openApiSizeBytes).toBeLessThan(512 * 1024);
  });
});
