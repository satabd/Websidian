---
title: Dialling in espresso
description: Our recipe, the order you change things in, and how to tell when a shot is right.
order: 1
duration: 25 min
level: Intermediate
tags: [espresso, recipe]
---
# Dialling in espresso

Every morning the first barista on bar **dials in**: adjusts the grinder until the house recipe tastes right. Beans age, humidity changes, the burrs warm up — yesterday's setting is only a starting point.

## The house recipe

| | Value |
|---|---|
| Dose (dry coffee) | 18.0 g |
| Yield (liquid espresso) | 36 g |
| Time (from button press) | 26–30 s |
| Brew ratio | 1 : 2 |

The brew ratio is yield divided by dose:

$$
r = \frac{\text{yield}}{\text{dose}} = \frac{36}{18} = 2
$$

## Change one thing at a time

```mermaid
flowchart TD
  S[Pull a shot<br/>18 g in · 36 g out] --> T{Taste}
  T -- sour, fast --> F[Grind finer]
  T -- bitter, slow --> C[Grind coarser]
  T -- balanced --> OK([Lock it in and note the setting])
  F --> P[Purge 2 g] --> S
  C --> P
```

> [!warning] Keep the dose fixed
> Weigh every dose. Changing dose *and* grind at the same time means you never learn which one fixed the shot.

## Workflow at the machine

1. Flush the group head for 2 seconds.
2. Dose 18.0 g into a dry, clean basket.
3. Distribute, then tamp level — firm, not heroic.
4. Lock in and start the shot **immediately**: a hot group cooks the coffee.
5. Stop at 36 g on the scale and note the time.
6. Taste. Every dial-in shot gets tasted.

> [!example] A real morning
> First shot: 36 g in 21 s, sour. Two steps finer, purge. Second shot: 36 g in 27 s, sweet with a long finish. Setting noted on the whiteboard: **4.5**.

## Check yourself

> [!question]- The shot is 36 g in 35 s and tastes bitter. What do you do?
> Grind one step coarser, purge, and pull again with the same 18 g dose.

> [!question]- What is the ratio of a 20 g dose pulled to 50 g?
> $50 / 20 = 2.5$, a 1 : 2.5 ratio — longer than our house recipe.
