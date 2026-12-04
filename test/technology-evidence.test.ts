/**
 * Phase 3 PR F: the Technology page's interpretation and evidence copy. Pins the approved wording and the
 * distinctions the backend audit established, and keeps out the names and claims that audit ruled out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { technology } from '../src/data/content.ts';
import { scanClaims, PAGE_APPROVED_TERMS } from '../scripts/claims.ts';

const e = technology.evidence;
const text = [e.title, ...e.approach.body, e.sourcesLead, ...e.groups.flatMap((g) => [g.title, ...g.names, g.note]), e.status].join(' ');

test('the approved interpretation wording is present verbatim', () => {
  assert.ok(e.approach.body[0] === 'GEPER applies a subset of ACMG/AMP evidence criteria and combines available evidence through a point-based interpretation framework. Its workflow incorporates the ClinGen SVI PVS1 decision framework and selected ClinGen evidence resources. Generated classifications are drafts requiring qualified human review.');
});

test('the approved sources are named, in the approved groups', () => {
  const by = Object.fromEntries(e.groups.map((g) => [g.title, g.names]));
  assert.deepEqual(by['Variant and population evidence'], ['ClinVar', 'gnomAD', '1000 Genomes']);
  assert.deepEqual(by['Genome and transcript resources'], ['Ensembl']);
  assert.deepEqual(by['Functional and protein resources'], ['UniProt', 'InterPro', 'AlphaMissense', 'AlphaFold DB']);
  assert.deepEqual(by['Phenotype and disease resources'], ['HPO', 'Orphanet', 'Selected ClinGen resources']);
});

test('the audit’s distinctions are kept', () => {
  const note = (name: string) => e.groups.find((g) => (g.names as readonly string[]).includes(name))!.note;
  assert.match(note('1000 Genomes'), /not used as ACMG evidence/);
  assert.match(note('AlphaFold DB'), /not an ACMG criterion/);
  assert.match(note('AlphaMissense'), /supporting-strength/);
  assert.match(note('Selected ClinGen resources'), /does not mean all ClinGen specifications are implemented/);
});

test('names and claims the audit ruled out do not appear', () => {
  const banned = [
    /\bVEP\b/, /SpliceAI/, /\bCADD\b/, /\bREVEL\b/, /\bOMIM\b/, /IndiGenomes/, /dbSNP/, /\bMANE\b/, /MaveDB/,
    /MMSplice/, /Enformer/, /Borzoi/, /SpliceFormer/, /SpliceBERT/, /HyenaDNA/, /ESM-?2/, /Evo ?2/, /RNA-FM/,
    /CPIC/, /PharmGKB/, /pharmacogen/i, /VCEP/, /Pejaver/, /Tavtigian/, /Bayesian/i,
    /\ball (28|twenty-eight)\b/i, /\b28\b/, /production[- ]ready/i, /certif/i, /regulatory/i, /\baccura/i,
    /foundation model/i, /\bvalidated\b(?<!not been clinically validated)/,
  ];
  for (const re of banned) assert.ok(!re.test(text), `must not appear: ${re}`);
});

test('the disclosures are kept', () => {
  assert.match(e.status, /in development/);
  assert.match(e.status, /not publicly available/);
  assert.match(e.status, /not been clinically validated/);
  assert.match(text, /requiring qualified human review/);
});

test('only the approved terms need the page-scoped exception', () => {
  const hits = scanClaims(text, { approvedTerms: PAGE_APPROVED_TERMS['technology.html'] });
  assert.deepEqual(hits, []);
});
