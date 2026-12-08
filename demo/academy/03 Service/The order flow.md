---
title: The order flow
description: Who does what between "hello" and "enjoy" — and the call-backs that stop wrong drinks.
order: 1
duration: 15 min
level: Beginner
tags: [service, till]
---
# The order flow

On a busy morning four people touch every order. The flow below is how we keep it fast *and* right.

```mermaid
sequenceDiagram
  participant G as Guest
  participant T as Till
  participant B as Bar
  participant H as Handoff
  G->>T: Orders an oat flat white
  T->>T: Repeats it back, asks name
  T->>B: Cup marked OAT · FW · Sam
  B->>B: Shot + oat milk + pour
  B->>H: Calls "Oat flat white for Sam"
  H->>G: Hands over, eye contact, "Enjoy"
```

## Call-backs

At every step, say the drink out loud. It feels silly for a week and then saves you from remaking drinks forever.

| Step | Say | Catches |
|---|---|---|
| Till | "One oat flat white, for Sam?" | Mishearing |
| Bar | "Oat flat white" when you grab the cup | Wrong milk |
| Handoff | "Oat flat white for Sam" | Wrong guest |

> [!tip] Mark cups the same way every time
> Milk first (OAT, SOY, SKIM), then drink (FW, CAP, LAT), then name. The bar reads cups faster than tickets.

## Check yourself

> [!question]- Why does the till repeat the order back?
> Most wrong drinks start at the till. Repeating it back costs two seconds and catches the mistake before anyone makes anything.
