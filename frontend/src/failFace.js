// The placeholder face on "Payment failed": our own brush-drawn bread slice. Its eyes look left, right, down,
// straight at you, then roll (checkout.css). The rough edge on the ink lines is what gives them the brush look.
export const FAIL_FACE = `<svg class="ff" viewBox="0 0 240 230" aria-hidden="true">
  <filter id="ff-ink" x="-8%" y="-8%" width="116%" height="116%"><feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="3" seed="7"/><feDisplacementMap in="SourceGraphic" scale="5" xChannelSelector="R" yChannelSelector="G"/></filter>
  <g filter="url(#ff-ink)">
    <path class="ff-bread" d="M47 98C20 90 16 52 44 35C72 12 172 11 198 36C224 54 218 90 193 97C197 132 199 170 195 201C192 214 175 215 121 214C66 215 50 214 46 201C41 170 44 130 47 98Z"/>
    <path class="ff-dry" d="M52 92C30 82 30 56 50 43C78 24 160 22 190 42"/>
    <path class="ff-line ff-brow" d="M62 64C74 62 90 56 103 49M138 47C150 55 164 60 178 61"/>
    <path class="ff-line" d="M126 124C127 134 128 143 125 150C121 161 107 160 105 149"/>
    <path class="ff-line ff-mouth" d="M82 187C94 172 108 184 120 180C133 174 147 172 160 184"/>
    <path class="ff-eye" d="M88 72C108 71 119 86 118 103C118 121 104 133 87 132C70 132 57 119 58 101C59 84 70 73 88 72Z"/>
    <path class="ff-eye" d="M155 70C172 70 183 83 183 99C183 116 170 127 154 127C138 128 126 115 126 98C126 82 138 71 155 70Z"/>
  </g>
  <g class="ff-pupils">
    <path d="M89 90C96 90 102 95 101 103C101 110 95 115 88 114C81 114 76 109 77 101C78 94 82 90 89 90Z"/>
    <path d="M155 88C162 87 167 93 167 99C167 107 161 111 154 111C147 111 143 106 143 99C143 92 148 89 155 88Z"/>
  </g>
</svg>`;
