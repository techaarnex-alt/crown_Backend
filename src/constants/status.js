const REPORT_STATUS = {
  DRAFT: 'Draft',
  FINAL: 'Final',
};

const INVOICE_STATUS = {
  PENDING: 'Pending',
  PARTIAL: 'Partial',
  PAID: 'Paid',
  REFUNDED: 'Refunded',
};

const PAYMENT_METHODS = {
  CASH: 'Cash',
  UPI: 'UPI',
  DEBIT_CARD: 'Debit Card',
  CREDIT_CARD: 'Credit Card',
  BANK_TRANSFER: 'Bank Transfer',
  ONLINE_PAYMENT: 'Online Payment',
  CHEQUE: 'Cheque',
  // Legacy values are retained so historical transaction records stay valid.
  CARD: 'Card',
  NET_BANKING: 'Net Banking',
  OTHER: 'Other',
};

const PAYMENT_KINDS = {
  PAYMENT: 'payment',
  REFUND: 'refund',
};

const DOCUMENT_TYPES = {
  REPORT_WITH_LETTERHEAD: 'report_with_letterhead',
  REPORT_WITHOUT_LETTERHEAD: 'report_without_letterhead',
  INVOICE: 'invoice',
};

module.exports = {
  REPORT_STATUS,
  INVOICE_STATUS,
  PAYMENT_METHODS,
  PAYMENT_KINDS,
  DOCUMENT_TYPES,
};
