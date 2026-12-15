"""AirCanvas lab: offline tools around the AirCanvas hand-landmark recording format.

Nothing here runs while you draw: the app tracks hands in the browser. The lab extracts
landmark recordings from video files, evaluates the cursor filters on them and analyses pinch
measurements, using NumPy ports of the app's own algorithms that are tested against values
computed by the app's TypeScript code.
"""

__version__ = "1.0.0"
