import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { JobPermanentFailure, Subscription } from "@collector/api";
import { setActiveLocale } from "../i18n/active-locale.ts";
import { subscribeJobPermanentFailureAlerts } from "./job-permanent-failure-alerts.ts";

function subscriptionFrom(teardown: () => void): Subscription {
  const unsub = () => {
    teardown();
  };
  unsub.unsubscribe = unsub;
  return unsub as Subscription;
}

describe("subscribeJobPermanentFailureAlerts (#640)", () => {
  it("upserts a danger AlertStack entry for a permanent failure", () => {
    let listener: ((failure: JobPermanentFailure) => void) | undefined;
    const jobs = {
      subscribeJobPermanentFailure: (
        onUpdate: (failure: JobPermanentFailure) => void,
      ) => {
        listener = onUpdate;
        return subscriptionFrom(() => {
          listener = undefined;
        });
      },
    };
    const upserted: Array<{ id: string; input: unknown }> = [];

    const unsubscribe = subscribeJobPermanentFailureAlerts(jobs, {
      upsert(id, input) {
        upserted.push({ id, input });
      },
    });
    assert.equal(typeof listener, "function");

    listener?.({
      id: "j1",
      type: "__test_noop",
      summary: "noop permanent fail",
      detail: "tech dump",
      attempts: 1,
    });

    assert.deepEqual(upserted, [
      {
        id: "job-failed-j1",
        input: {
          tone: "danger",
          dismissible: true,
          message: "Job “__test_noop” failed",
          detail: "tech dump",
        },
      },
    ]);

    unsubscribe();
    listener?.({
      id: "j2",
      type: "__test_noop",
      summary: "late",
      attempts: 1,
    });
    assert.equal(upserted.length, 1);
  });

  it("translates generic failures into the active locale", () => {
    const messages: unknown[] = [];
    setActiveLocale("ru");
    try {
      subscribeJobPermanentFailureAlerts(
        {
          subscribeJobPermanentFailure(onUpdate) {
            onUpdate({
              id: "j3",
              type: "vaultIndexSync",
              summary: "Job “vaultIndexSync” failed",
              attempts: 1,
            });
            return subscriptionFrom(() => {});
          },
        },
        {
          upsert(_id, input) {
            messages.push(input.message);
          },
        },
      );
    } finally {
      setActiveLocale("en");
    }
    assert.deepEqual(messages, ["Задача «vaultIndexSync» не выполнилась"]);
  });
});
