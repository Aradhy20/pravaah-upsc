import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCronSecret } from "@/lib/auth";
import { isPaymentSystemEnabled, getCashfreeProvider } from "@/lib/payments";
import { activateSubscriptionFromOrder } from "@/lib/payments/subscription-activator";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return handleReconcile(request);
}

export async function GET(request: NextRequest) {
  return handleReconcile(request);
}

async function handleReconcile(request: NextRequest) {
  try {
    const expectedSecret = getCronSecret();
    const authHeader = request.headers.get("authorization");

    // Accept cron / QStash secret via Authorization Bearer token
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Missing Authorization Bearer token." },
        { status: 401 }
      );
    }

    const providedSecret = authHeader.slice(7).trim();
    if (!providedSecret || providedSecret !== expectedSecret) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid credentials." },
        { status: 401 }
      );
    }

    if (!isPaymentSystemEnabled()) {
      return NextResponse.json({
        success: true,
        message: "Payment reconciliation skipped: payments system is currently disabled.",
        reconciled: 0,
      });
    }

    // Find orders that have been pending for more than 10 minutes
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const pendingOrders = await prisma.paymentOrder.findMany({
      where: {
        status: "PENDING",
        createdAt: { lt: tenMinutesAgo },
      },
      take: 50,
      orderBy: { createdAt: "asc" },
    });

    logger.info("Starting payment reconciliation scan", {
      pendingOrdersCount: pendingOrders.length,
    });

    let activatedCount = 0;
    let failedCount = 0;
    let stillPendingCount = 0;

    const provider = getCashfreeProvider();

    for (const order of pendingOrders) {
      const cfOrderId = order.cashfreeOrderId || order.gatewayOrderId || order.clientOrderId;

      try {
        const verification = await provider.verifyPayment(cfOrderId);

        if (verification.status === "PAID") {
          const activation = await activateSubscriptionFromOrder({
            orderId: order.id,
            cashfreePaymentId: verification.paymentId,
            paymentMethod: verification.paymentMethod,
            paidAt: verification.paidAt,
          });

          activatedCount++;
          logger.info("Payment reconciled to PAID and subscription activated", {
            orderId: order.id,
            clientOrderId: order.clientOrderId,
            alreadyActivated: activation.alreadyActivated,
          });
        } else if (
          verification.status === "FAILED" ||
          verification.status === "CANCELLED" ||
          verification.status === "USER_DROPPED"
        ) {
          await prisma.paymentOrder.update({
            where: { id: order.id },
            data: { status: verification.status },
          });

          failedCount++;
          logger.info("Payment reconciled to terminal failed state", {
            orderId: order.id,
            status: verification.status,
          });
        } else {
          // Still pending on Cashfree gateway
          // If pending for > 24 hours, expire the order
          const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
          if (order.createdAt < twentyFourHoursAgo) {
            await prisma.paymentOrder.update({
              where: { id: order.id },
              data: { status: "EXPIRED" },
            });
            logger.info("Payment order expired after 24h of inactivity", {
              orderId: order.id,
            });
          } else {
            stillPendingCount++;
          }
        }
      } catch (orderErr: any) {
        logger.warn("Failed to reconcile individual payment order", {
          orderId: order.id,
          error: orderErr.message,
        });
      }
    }

    logger.info("Payment reconciliation scan completed", {
      checked: pendingOrders.length,
      activated: activatedCount,
      failed: failedCount,
      stillPending: stillPendingCount,
    });

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      reconciliation: {
        scanned: pendingOrders.length,
        activated: activatedCount,
        failed: failedCount,
        stillPending: stillPendingCount,
      },
    });
  } catch (error: any) {
    logger.error("Payment reconciliation job error", error);
    return NextResponse.json(
      { success: false, error: error.message || "Reconciliation job failed" },
      { status: 500 }
    );
  }
}
