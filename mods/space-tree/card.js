// A group's card, in the space tree and the agents view: a filled header over its rows.

import { div } from "gpui-kit";

// The lists stay flat (scrolling and dragging go by their children), so each child draws
// its own slice of the card. The negative margin takes up the border and the rows' inset,
// keeping them in line with rows outside a group. The header (the first slice) fills the
// card to its border. No shadow: each slice would cast its own onto the next.
export const cardSlice = (t, child, first, last) => div().flex_none().mx(-4).bg(t.background)
  .border_l(1).border_r(1).border_color(t.foreground + "24")
  .when(first, el => el.mt(6).border_t(1).rounded_t(10))
  .when(!first, el => el.px(3))
  .when(last, el => el.border_b(1).rounded_b(10))
  .when(first !== last, el => el.pb(3))
  .child(child);

// Styles a header row. Filled like Herdr's selected tab pill; one step darker under the pointer.
// The corners follow the card's, inside its border. Folded, the header is the whole card.
export const cardHeader = (t, row, folded) => row.h(28).flex_none().px(11).gap(7).items_center()
  .rounded_t(9).when(folded, el => el.rounded_b(9))
  .text_size(11.5).bg(t.selected)
  .cursor_pointer().hover(s => s.bg(t.border));
