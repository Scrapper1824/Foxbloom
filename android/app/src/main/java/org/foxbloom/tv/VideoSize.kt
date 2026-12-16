package org.foxbloom.tv

import kotlin.math.roundToInt

/** `"w,h"` of the picture as shown (width stretched by the pixel aspect ratio); `"0,0"` until the size is known. */
fun videoSizeText(width: Int, height: Int, pixelRatio: Float): String =
    if (width <= 0 || height <= 0) "0,0" else "${(width * pixelRatio).roundToInt()},$height"
