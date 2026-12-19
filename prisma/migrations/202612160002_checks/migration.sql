ALTER SEQUENCE "Order_number_seq" RESTART WITH 101;
ALTER TABLE "Product" ADD CONSTRAINT nonnegative CHECK (available >= 0 AND reserved >= 0 AND transit >= 0 AND price >= 0 AND threshold >= 0);
ALTER TABLE "Shipment" ADD CONSTRAINT balance CHECK (cod = total - advance AND cod >= 0 AND advance >= 0);
ALTER TABLE "Payment" ADD CONSTRAINT amounts CHECK(amount >= 0 AND fee >= 0);
CREATE UNIQUE INDEX one_collection ON "Payment" ("orderId") WHERE kind = 'collection';
CREATE UNIQUE INDEX one_allocation ON "Payment" ("orderId") WHERE kind = 'payout';
CREATE UNIQUE INDEX one_decision ON "Payment" ("orderId") WHERE kind = 'refund';

