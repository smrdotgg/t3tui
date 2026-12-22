import { definePrimitive, type Frame, type Key, type PrimitiveContext, type RootProps } from "tui"

interface StageProps extends RootProps {
  /** Every key, before the field with the focus. True when it handled one. */
  first: (key: Key) => boolean
  /** Presses and the wheel no field under them took. */
  pointed: (key: Key, frame: Frame) => boolean
}

function createStage(name: string, restoreFocus: boolean) {
  return definePrimitive({
    name,
    state: (_context: PrimitiveContext<StageProps>) => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Layer = slot("layer", {
        trap: { modal: true, restoreFocus },
        keysFirst: (key, layer) => layer.props.first(key),
        mouse: (key, layer) => layer.props.pointed(key, layer.frame),
        draw: () => {},
      })
      return { Root, Layer }
    },
  })
}

/**
 * A layer that hears each key before the field inside it, so the app's shortcuts win over the
 * field's own editing keys. A second one drawn inside the first takes the focus while it is there.
 */
export const Stage = createStage("stage", true)

/**
 * The layer of a menu. The focus stays where it was under it, so there is none to give back: that
 * would take it from a list the menu opens.
 */
export const MenuStage = createStage("menu-stage", false)
