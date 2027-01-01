import { AtlasWorker, AtlasWorkerJob } from "../../utils/worker-base.js";
import { logger } from "../../../config/logger.js";

interface EmailInvoiceInput {
  invoiceId: string;
  invoiceNumber: string;
  totalAmount: number;
  currency: string;
}

interface EmailInvoiceOutput {
  emailSentAt: string;
  status: string;
}

/**
 * Mocks the process of sending an invoice to a customer via email.
 */
class EmailInvoiceWorker extends AtlasWorker<
  EmailInvoiceInput,
  EmailInvoiceOutput
> {
  readonly taskType = "atlas.invoice.email";

  async execute(
    job: AtlasWorkerJob<EmailInvoiceInput>,
  ): Promise<EmailInvoiceOutput> {
    const { invoiceId, invoiceNumber, totalAmount, currency } = job.variables;

    logger.info(
      `[EmailInvoiceWorker] Sending invoice ${invoiceNumber} ($${totalAmount} ${currency}) to customer...`,
    );

    // Simulamos el tiempo de envío de correo
    await new Promise((resolve) => setTimeout(resolve, 1000));

    logger.info(
      `[EmailInvoiceWorker] ✓ Email sent successfully for invoice ${invoiceNumber}.`,
    );

    return {
      emailSentAt: new Date().toISOString(),
      status: "SENT",
    };
  }
}

export const emailInvoiceWorker = new EmailInvoiceWorker();
