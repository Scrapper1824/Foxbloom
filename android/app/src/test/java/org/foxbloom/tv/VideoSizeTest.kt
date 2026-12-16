package org.foxbloom.tv

import org.junit.Assert.assertEquals
import org.junit.Test

class VideoSizeTest {
    @Test fun squarePixelsKeepTheirSize() {
        assertEquals("1920,1080", videoSizeText(1920, 1080, 1f))
    }

    @Test fun anamorphicWidthIsStretchedByThePixelRatio() {
        assertEquals("1920,1080", videoSizeText(1440, 1080, 1.333f))
    }

    @Test fun unknownSizeIsZero() {
        assertEquals("0,0", videoSizeText(0, 0, 1f))
        assertEquals("0,0", videoSizeText(1920, 0, 1f))
        assertEquals("0,0", videoSizeText(0, 1080, 1f))
    }
}
