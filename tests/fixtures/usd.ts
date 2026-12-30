// A small USD scene made for these tests, as text, and as Apple's usdcat writes it in the compact form (deflated, in base 64).
// A strip of cloth with a bone, a material and a clip; and a box in two sizes, as variants.
export const USDA = `#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 0.1
    upAxis = "Z"
    timeCodesPerSecond = 10
    customLayerData = {
        dictionary a = {
            int b = 3
        }
        string c = "d"
    }
)
def Xform "World" (
    variants = {
        string size = "big"
    }
    prepend variantSets = "size"
)
{
    def Mesh "Strip" (
        prepend apiSchemas = ["MaterialBindingAPI", "SkelBindingAPI"]
    )
    {
        int[] faceVertexCounts = [4, 4, 4, 4, 4, 4]
        int[] faceVertexIndices = [0,1,3,2, 2,3,5,4, 4,5,7,6, 6,7,9,8, 8,9,11,10, 10,11,13,12]
        point3f[] points = [(0,0,0),(1,0,0),(0,1,0),(1,1,0),(0,2,0),(1,2,0),(0,3,0),(1,3,0),(0,4,0),(1,4,0),(0,5,0),(1,5,0),(0,6,0),(1,6,0)]
        color3f[] primvars:displayColor = [(1,0,0),(0,1,0),(0,0,1),(1,0,0),(0,1,0),(0,0,1)] (
            interpolation = "uniform"
        )
        texCoord2f[] primvars:st = [(0,0),(1,0),(0,1),(1,1),(0,2),(1,2),(0,3),(1,3),(0,4),(1,4),(0,5),(1,5),(0,6),(1,6)] (
            interpolation = "vertex"
        )
        rel material:binding = </World/Look>
        rel skel:skeleton = </World/Skel>
        int[] primvars:skel:jointIndices = [0,0,0,0,0,0,0,0,1,1,1,1,1,1] (
            elementSize = 1
            interpolation = "vertex"
        )
        float[] primvars:skel:jointWeights = [1,1,1,1,1,1,1,1,1,1,1,1,1,1] (
            elementSize = 1
            interpolation = "vertex"
        )
    }
    def Skeleton "Skel" (
        prepend apiSchemas = ["SkelBindingAPI"]
    )
    {
        uniform token[] joints = ["root", "root/tip"]
        uniform matrix4d[] bindTransforms = [((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,0,0,1)), ((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,3,0,1))]
        uniform matrix4d[] restTransforms = [((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,0,0,1)), ((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,3,0,1))]
        rel skel:animationSource = </World/Skel/Wave>
        def SkelAnimation "Wave"
        {
            uniform token[] joints = ["root/tip"]
            float3[] translations = [(0,3,0)]
            quatf[] rotations.timeSamples = {
                0: [(1,0,0,0)],
                10: [(0.7071068,0,0,0.7071068)],
            }
            half3[] scales = [(1,1,1)]
        }
    }
    def Material "Look"
    {
        token outputs:surface.connect = </World/Look/S.outputs:surface>
        def Shader "S"
        {
            uniform token info:id = "UsdPreviewSurface"
            color3f inputs:diffuseColor.connect = </World/Look/T.outputs:rgb>
            float inputs:roughness = 0.25
            float inputs:metallic = 1
            token outputs:surface
        }
        def Shader "T"
        {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @tex/w.png@
            token inputs:wrapS = "clamp"
            float3 outputs:rgb
        }
    }
    variantSet "size" = {
        "big" {
            def Cube "Box"
            {
                double size = 4
                double3 xformOp:translate.timeSamples = {
                    0: (0, 0, 5),
                    10: (0, 0, 7),
                }
                uniform token[] xformOpOrder = ["xformOp:translate"]
            }
        }
        "small" {
            def Cube "Box"
            {
                double size = 1
            }
        }
    }
}
`;
export const USDC = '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';
