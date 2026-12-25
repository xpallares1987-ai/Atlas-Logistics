/**
 * @file EblSection.test.tsx
 * @description Static-render tests of the eBL section: holder and role, the ledger blocks, the gated actions and the chain verification result.
 * @module @atlas/frontend/components/ShipmentFile/Drawer/__tests__/EblSection
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { beforeAll, describe, expect, it } from "vitest";
import en from "../../../../locales/en";
import { EblSectionView, type EblSectionViewProps } from "../EblSection";
import type { EblLedger, TransportDocument } from "../../types/index";

// ==== 1. FIXTURES ====

const i18n = createInstance();
beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

const doc = (over: Partial<TransportDocument> = {}): TransportDocument =>
  ({
    id: "test_doc_1",
    documentType: "HBL",
    number: "TEST-HBL-1",
    status: "ISSUED",
    releaseType: "EBL",
    actions: {
      edit: false,
      issue: false,
      amend: false,
      release: false,
      void: true,
      endorse: true,
      surrender: true,
    },
    ebl: {
      recordId: "test_rec_1",
      status: "PLEDGED",
      currentHolder: "Test Bank Ltd",
      currentHolderRole: "BANK",
      totalEndorsements: 2,
    },
    ...over,
  }) as TransportDocument;

const ledger: EblLedger = {
  record: { id: "test_rec_1", status: "PLEDGED" },
  blocks: [
    {
      id: "test_blk_1",
      blockNumber: 1,
      transferType: "ORIGINAL_ISSUE",
      fromParty: "Atlas Operator",
      toParty: "Test Shipper Co",
      timestamp: "2026-12-20T10:00:00.000Z",
    },
    {
      id: "test_blk_2",
      blockNumber: 2,
      transferType: "PLEDGE_TO_BANK",
      fromParty: "Test Shipper Co",
      toParty: "Test Bank Ltd",
      timestamp: "2026-12-21T10:00:00.000Z",
    },
  ],
  verification: { isValid: true, totalBlocks: 2, verifiedAt: "" },
};

const render = (props: Partial<EblSectionViewProps> = {}) =>
  renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <EblSectionView
        doc={doc()}
        ledger={ledger}
        verification={null}
        verifying={false}
        onVerify={() => {}}
        onEndorse={() => {}}
        onSurrender={() => {}}
        {...props}
      />
    </I18nextProvider>,
  );

// ==== 2. TESTS ====

describe("EblSectionView", () => {
  it("shows the holder, the role label and the record status", () => {
    const html = render();
    expect(html).toContain("Test Bank Ltd");
    expect(html).toContain(en.shipmentFile.documents.ebl.role.BANK);
    expect(html).toContain(en.shipmentFile.documents.ebl.status.PLEDGED);
  });

  it("lists every ledger block with its parties and transfer type", () => {
    const html = render();
    expect(html).toContain("Test Shipper Co → Test Bank Ltd");
    expect(html).toContain(
      en.shipmentFile.documents.ebl.transfer.PLEDGE_TO_BANK,
    );
    expect(html.match(/<li/g)).toHaveLength(2);
  });

  it("hides Endorse when the server does not allow it", () => {
    const base = doc();
    const html = render({
      doc: doc({ actions: { ...base.actions, endorse: false } }),
    });
    expect(html).not.toContain(
      `>${en.shipmentFile.documents.actions.endorse}<`,
    );
    expect(html).toContain(`>${en.shipmentFile.documents.actions.surrender}<`);
  });

  it("shows the success text after a valid chain verification", () => {
    const html = render({
      verification: { isValid: true, totalBlocks: 2, verifiedAt: "" },
    });
    expect(html).toContain('role="status"');
    expect(html).toContain("2 blocks");
  });

  it("names the corrupted block after a failed verification", () => {
    const html = render({
      verification: {
        isValid: false,
        totalBlocks: 2,
        corruptedBlockNumber: 2,
        verifiedAt: "",
      },
    });
    expect(html).toContain("block 2");
  });
});
