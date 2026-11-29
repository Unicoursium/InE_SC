# Autodesk Fusion script: rebuilds the concept collar shown on the app's
# "Connect collar" page (web/device-viewer.js) as solid bodies.
#
# The numbers below are the same ones the web viewer uses, in its own abstract
# units. SCALE_MM turns one viewer unit into millimetres. This is the software
# team's concept shape, not the dimensions of the real PCDE hardware.
import math
import os
import traceback

import adsk.core
import adsk.fusion

SCALE_MM = 20.0          # 1 viewer unit = 20 mm  ->  case about 53 x 32 x 11 mm
SINGLE_BODY = True       # True: everything joined into one body. False: one body per part.
APPLY_COLOURS = True     # best effort; geometry is built even if this fails

# Colours from the viewer (0-1 RGB).
PEARL = (.77, .79, .81)
GRAPHITE = (.13, .16, .19)
GLASS = (.075, .115, .145)
LAMP_RIM = (.50, .56, .59)
LAMP = (105 / 255, 211 / 255, 126 / 255)   # "connected" green
MARK = (.68, .76, .78)
HIGHLIGHT = (.43, .51, .55)
SENSOR_RING = (.21, .26, .30)
SENSOR_WINDOW = (.055, .09, .115)
SENSOR_DOT_A = (.23, .34, .42)
SENSOR_DOT_B = (.30, .36, .45)
PIN = (.73, .72, .63)


class Builder:
    def __init__(self, design):
        self.design = design
        self.root = design.rootComponent
        self.k = SCALE_MM / 10.0   # Fusion's API works in centimetres
        self.planes = {}
        self.base_appearance = None
        self.appearances = {}
        self.parts = []

    # ---- helpers ---------------------------------------------------------
    def value(self, units):
        return adsk.core.ValueInput.createByReal(units * self.k)

    def plane(self, z):
        key = round(z, 6)
        if key not in self.planes:
            planes = self.root.constructionPlanes
            plane_input = planes.createInput()
            plane_input.setByOffset(self.root.xYConstructionPlane, self.value(z))
            plane = planes.add(plane_input)
            plane.isLightBulbOn = False
            self.planes[key] = plane
        return self.planes[key]

    def point(self, x, y):
        return adsk.core.Point3D.create(x * self.k, y * self.k, 0)

    def draw_rounded_rect(self, sketch, cx, cy, w, h, r):
        r = max(0.0, min(r, 0.45 * min(w, h)))
        corners = [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2),
                   (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]
        lines = sketch.sketchCurves.sketchLines
        first = lines.addByTwoPoints(self.point(*corners[0]), self.point(*corners[1]))
        second = lines.addByTwoPoints(first.endSketchPoint, self.point(*corners[2]))
        third = lines.addByTwoPoints(second.endSketchPoint, self.point(*corners[3]))
        fourth = lines.addByTwoPoints(third.endSketchPoint, first.startSketchPoint)
        edges = [first, second, third, fourth]
        if r * self.k > 1e-4:
            arcs = sketch.sketchCurves.sketchArcs
            for index in range(4):
                a, b = edges[index], edges[(index + 1) % 4]
                arcs.addFillet(a, a.endSketchPoint.geometry, b, b.startSketchPoint.geometry, r * self.k)

    def rounded_profile(self, z, cx, cy, w, h, r):
        sketch = self.root.sketches.add(self.plane(z))
        sketch.isComputeDeferred = True
        self.draw_rounded_rect(sketch, cx, cy, w, h, r)
        sketch.isComputeDeferred = False
        sketch.isVisible = False
        return sketch.profiles.item(0)

    def combine(self, bodies):
        if len(bodies) == 1:
            return bodies[0]
        tools = adsk.core.ObjectCollection.create()
        for body in bodies[1:]:
            tools.add(body)
        combine_input = self.root.features.combineFeatures.createInput(bodies[0], tools)
        combine_input.operation = adsk.fusion.FeatureOperations.JoinFeatureOperation
        self.root.features.combineFeatures.add(combine_input)
        return bodies[0]

    def finish(self, body, name, colour):
        body.name = name
        if not SINGLE_BODY:
            self.paint(body, colour)
        self.parts.append(body)
        return body

    # ---- shapes ----------------------------------------------------------
    def rounded_body(self, name, colour, cx, cy, w, h, r, layers):
        """Stack of rounded rectangles, one per (inset, z) layer, joined by lofts."""
        profiles = [self.rounded_profile(z, cx, cy, w - inset * 2, h - inset * 2, r - inset)
                    for inset, z in layers]
        lofts = self.root.features.loftFeatures
        segments = []
        for lower, upper in zip(profiles, profiles[1:]):
            loft_input = lofts.createInput(adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
            loft_input.loftSections.add(lower)
            loft_input.loftSections.add(upper)
            loft_input.isSolid = True
            segments.append(lofts.add(loft_input).bodies.item(0))
        return self.finish(self.combine(segments), name, colour)

    def cylinder(self, name, colour, cx, cy, r, z0, z1):
        sketch = self.root.sketches.add(self.plane(z0))
        sketch.sketchCurves.sketchCircles.addByCenterRadius(self.point(cx, cy), r * self.k)
        sketch.isVisible = False
        extrude = self.root.features.extrudeFeatures.addSimple(
            sketch.profiles.item(0), self.value(z1 - z0),
            adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
        return self.finish(extrude.bodies.item(0), name, colour)

    def strap_loop(self, name, cx):
        z0, z1 = -.11, .10
        sketch = self.root.sketches.add(self.plane(z0))
        sketch.isComputeDeferred = True
        self.draw_rounded_rect(sketch, cx, 0, .72, 1.20, .25)
        self.draw_rounded_rect(sketch, cx, 0, .35, .77, .12)
        sketch.isComputeDeferred = False
        sketch.isVisible = False
        ring = None
        for index in range(sketch.profiles.count):
            profile = sketch.profiles.item(index)
            if profile.profileLoops.count == 2:
                ring = profile
        if ring is None:
            raise RuntimeError('Strap loop profile not found')
        extrude = self.root.features.extrudeFeatures.addSimple(
            ring, self.value(z1 - z0), adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
        return self.finish(extrude.bodies.item(0), name, GRAPHITE)

    # ---- colour (optional) -----------------------------------------------
    def find_base_appearance(self):
        app = adsk.core.Application.get()
        wanted = ('Plastic - Matte', 'Plastic - Glossy', 'Paint - Enamel Glossy')
        for prefix in wanted:
            for index in range(app.materialLibraries.count):
                library = app.materialLibraries.item(index)
                try:
                    for inner in range(library.appearances.count):
                        appearance = library.appearances.item(inner)
                        if appearance.name.startswith(prefix) and appearance.appearanceProperties.itemByName('Color'):
                            return appearance
                except Exception:
                    continue
        return None

    def paint(self, body, colour):
        if not APPLY_COLOURS or colour is None:
            return
        try:
            if self.base_appearance is None:
                self.base_appearance = self.find_base_appearance() or False
            if not self.base_appearance:
                return
            rgb = tuple(int(round(max(0, min(1, channel)) * 255)) for channel in colour)
            if rgb not in self.appearances:
                copy = self.design.appearances.addByCopy(self.base_appearance, 'Pawprint %02x%02x%02x' % rgb)
                prop = adsk.core.ColorProperty.cast(copy.appearanceProperties.itemByName('Color'))
                prop.value = adsk.core.Color.create(rgb[0], rgb[1], rgb[2], 255)
                self.appearances[rgb] = copy
            body.appearance = self.appearances[rgb]
        except Exception:
            pass

    # ---- the collar ------------------------------------------------------
    def build(self):
        # Neighbouring parts overlap by a hair so they can be joined into one solid.
        self.strap_loop('Strap loop left', -1.53)
        self.strap_loop('Strap loop right', 1.53)

        # Case: chamfered back, straight wall, stepped front rim.
        self.rounded_body('Case', PEARL, 0, 0, 2.65, 1.62, .47,
                          [(.13, -.27), (.035, -.23), (0, -.13), (0, .12), (.055, .25), (.12, .28)])
        # Glass face, slightly domed.
        self.rounded_body('Glass face', GLASS, 0, .025, 1.75, .82, .30,
                          [(0, .270), (.035, .305), (.065, .315)])

        # Connection lamp in the top right corner.
        self.cylinder('Lamp rim', LAMP_RIM, .91, .46, .098, .275, .307)
        self.cylinder('Lamp lens', LAMP, .91, .46, .074, .300, .312)

        # Three readout marks and a thin highlight line on the glass.
        for index in range(3):
            self.rounded_body('Readout mark %d' % (index + 1), MARK, -.21 + index * .21, .025,
                              .065, .19, .032, [(0, .310), (.005, .323)])
        self.rounded_body('Highlight line', HIGHLIGHT, -.18, .285, 1.10, .026, .013,
                          [(0, .300), (0, .321)])

        # Underside: sensor ring, dark window, two optical dots, two charging pins.
        self.cylinder('Sensor ring', SENSOR_RING, 0, 0, .39, -.335, -.255)
        self.cylinder('Sensor window', SENSOR_WINDOW, 0, 0, .30, -.339, -.330)
        self.cylinder('Sensor dot A', SENSOR_DOT_A, -.10, .09, .065, -.343, -.335)
        self.cylinder('Sensor dot B', SENSOR_DOT_B, .11, -.07, .055, -.343, -.335)
        for index, px in enumerate((-.64, .64)):
            self.cylinder('Charging pin %d' % (index + 1), PIN, px, -.27, .052, -.307, -.250)

        if SINGLE_BODY:
            case = next(body for body in self.parts if body.name == 'Case')
            merged = self.combine([case] + [body for body in self.parts if body is not case])
            merged.name = 'Pawprint collar'
            self.paint(merged, PEARL)


def run(context):
    ui = None
    log = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'last-run.log')
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
        design = adsk.fusion.Design.cast(app.activeProduct)
        design.designType = adsk.fusion.DesignTypes.ParametricDesignType
        builder = Builder(design)
        builder.build()
        app.activeViewport.fit()
        names = [design.rootComponent.bRepBodies.item(i).name for i in range(design.rootComponent.bRepBodies.count)]
        with open(log, 'w') as handle:
            handle.write('OK\n' + '\n'.join(names) + '\n')
        ui.messageBox('Pawprint collar concept built: %d bodies, 1 unit = %g mm.' % (len(names), SCALE_MM))
    except Exception:
        message = traceback.format_exc()
        try:
            with open(log, 'w') as handle:
                handle.write('FAILED\n' + message)
        except Exception:
            pass
        if ui:
            ui.messageBox('Pawprint collar script failed:\n' + message)
