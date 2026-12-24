"use client";

import { useState } from "react";
import { looks, plain, wear, type LookId } from "./looks";
import { Board, cx, Headline, Label } from "./parts";
import { useReportWear } from "./wears";
import base from "./landing.module.css";
import s from "./examples.module.css";

/** Each business as it was described to Embel, word for word, and the three looks that came back. */
const examples: readonly {
  looks: readonly [LookId, LookId, LookId];
  request: string;
  layout: "tall" | "row" | "wide";
}[] = [
  {
    looks: ["k2", "k1", "k3"],
    layout: "tall",
    request:
      "A B2B analytics platform for mid-size logistics companies that turns fleet telematics, warehouse scans and delivery data into one live dashboard with delay predictions, so operations managers can fix late shipments before customers notice.",
  },
  {
    looks: ["o1", "o2", "o3"],
    layout: "row",
    request:
      "A family cidery in the Eastern Townships of Quebec making dry, small-batch craft ciders from heritage apple varieties grown on our own orchard, with a tasting room open on weekends and sales to restaurants and wine shops.",
  },
  {
    looks: ["t1", "t2", "t3"],
    layout: "wide",
    request:
      "A small-batch hot sauce maker on the Nova Scotia coast. We ferment local peppers with sea salt and wild ingredients like haskap berries and sea buckthorn, and sell bold, bright sauces at farmers markets, in local grocers and online across Canada.",
  },
];

export function Examples() {
  const [last, setLast] = useState<LookId>("k2");
  const { field } = looks[last];
  useReportWear("examples", field.bg, field.text);
  return (
    <section id="examples" data-section="examples" className={s.examples} aria-labelledby="examples-title">
      <div className={base.quiet} style={plain}>
        <Headline
          id="examples-title"
          strong={
            <>
              Three <span className={base.whole}>made-up</span> businesses.
            </>
          }
          soft="Nine real outfits."
        />
        <p className={base.quietNote}>
          The businesses are invented. The requests, the logos and the boards are what went into Embel and what came
          out. Pick a board to try it on.
        </p>
      </div>
      {examples.map((example) => (
        <Example key={example.layout} {...example} onWear={setLast} />
      ))}
    </section>
  );
}

function Example({
  looks: ids,
  request,
  layout,
  onWear,
}: (typeof examples)[number] & { onWear: (look: LookId) => void }) {
  const [on, setOn] = useState(ids[0]);
  const look = looks[on];
  const choose = (id: LookId) => {
    setOn(id);
    onWear(id);
  };
  return (
    <article className={cx(s.example, s[layout])} style={wear(on)} aria-label={look.brandName}>
      <div className={cx(base.wall, s.request)}>
        <Label look={on} />
        <h3>{look.brandName}</h3>
        <blockquote>{request}</blockquote>
      </div>
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          className={s.board}
          data-on={id === on || undefined}
          aria-pressed={id === on}
          onClick={() => choose(id)}
        >
          <Board
            look={id}
            sizes={layout === "row" ? "(min-width: 1120px) 34vw, 100vw" : "(min-width: 1120px) 50vw, 100vw"}
          />
        </button>
      ))}
    </article>
  );
}
